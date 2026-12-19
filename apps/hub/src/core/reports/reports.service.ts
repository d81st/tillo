import { pool, query } from '../../db/pool.js';
import { config } from '../../config.js';
import { buildReport } from './reports.build.js';
import { coreNumbers } from './reports.core.js';
import { reportDetails } from './reports.details.js';
import { HttpError } from '../../middleware/errors.js';
import { can, seesShiftMoney } from '../../middleware/auth.js';
import { businessDayRange } from '../lib/period.js';
import { getOpenShift } from '../lib/shift.js';
import { getSettings } from '../lib/settings.js';
import { todayInBusinessTz } from '../lib/clock.js';
import type { ReportFilter } from './reports.filter.js';
import { headerMoney, type HeaderShift } from './reports.header-money.js';
import { loadShift, shiftFilter } from '../shifts/index.js';
import type { ModuleKey } from '../lib/modules.js';
import type { AuthUser } from '../../middleware/auth.js';
import { reportParts, saleStandalone, type DetailOpts } from './reports.parts.js';

/** Фильтр отчёта из query: ?from&to (даты клуба) | ?shiftId=N | ?shift=current */
export async function resolveFilter(q: Record<string, unknown>): Promise<{ filter: ReportFilter; label: string }> {
  if (q.shift === 'current' || q.shiftId) {
    let id = Number(q.shiftId);
    if (q.shift === 'current') {
      const open = await getOpenShift(pool);
      if (!open) throw new HttpError(404, 'Смена не открыта', 'NO_SHIFT');
      id = open.id;
    }
    const sh = await loadShift(pool, id);
    return { filter: shiftFilter(sh), label: `Смена #${sh.id}` };
  }
  const from = typeof q.from === 'string' ? q.from : todayInBusinessTz();
  const to = typeof q.to === 'string' ? q.to : from;
  const r = await businessDayRange(pool, from, to);
  return { filter: { kind: 'range', ...r }, label: from === to ? from : `${from} — ${to}` };
}

/** Живое состояние отраслей для шапки (занятые точки, ближайшие брони): только включённые модули */
async function partSummaries(modules: readonly ModuleKey[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const loads = reportParts().flatMap((p) => (p.summary ? [p.summary] : []));
  const got = await Promise.all(loads.map((s) => (s.modules.every((m) => modules.includes(m)) ? s.load(pool) : Promise.resolve(s.empty))));
  for (const g of got) Object.assign(out, g);
  return out;
}

/**
 * Сводка для шапки и пульта. Считаем только включённые модули: клубу «только долги»
 * не нужны ни точки, ни смена, ни склад — и база их не трогает.
 * Серверного времени в теле нет (оно в заголовке X-Server-Now): тело не меняется,
 * пока не изменились данные, — и опрос получает короткий ответ 304.
 */
export async function buildSummary(canSeeMoney: boolean, modules: readonly ModuleKey[], businessId: number | null, seesShift = true) {
  const on = (m: ModuleKey) => modules.includes(m);
  const [live, open, settings, lowStock] = await Promise.all([
    partSummaries(modules),
    on('shifts')
      ? query<HeaderShift & { checklist: { open?: string[] } | null; opened_by: string | null }>(
          `SELECT sh.id, sh.opened_at, sh.cash_start, sh.checklist,
                  COALESCE(NULLIF(u.full_name, ''), u.username) AS opened_by
           FROM shifts sh LEFT JOIN users u ON u.id = sh.opened_by
           WHERE sh.status = 'open' LIMIT 1`,
        )
      : Promise.resolve({ rows: [] }),
    getSettings(pool),
    on('bar')
      ? query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM products WHERE is_active AND track_stock AND stock_qty <= low_stock_threshold`)
      : Promise.resolve({ rows: [{ n: 0 }] }),
  ]);
  const today = todayInBusinessTz();
  const range = await businessDayRange(pool, today, today);
  const shiftRow = open.rows[0] ?? null;
  const money = await headerMoney({ businessId, day: today, range, canSeeMoney, debtsOn: on('debts'), shift: shiftRow });
  return {
    ...live,
    business: { name: settings.name, openTime: settings.openTime, closeTime: settings.closeTime },
    shift: shiftRow
      ? {
          id: shiftRow.id,
          openedAt: shiftRow.opened_at,
          openedBy: shiftRow.opened_by,
          // Суммы смены — только тем, кто ведёт смену или смотрит отчёты
          revenue: seesShift ? (money.shiftMoney?.revenue ?? 0) : 0,
          expectedCash: seesShift ? (money.shiftMoney?.expectedCash ?? 0) : 0,
          cashIn: seesShift ? (money.shiftMoney?.cashIn ?? 0) : 0,
          cardIn: seesShift ? (money.shiftMoney?.cardIn ?? 0) : 0,
          expenses: seesShift ? (money.shiftMoney?.expenses ?? 0) : 0,
          // Сколько пунктов чек-листа открытия отмечено (только из тех, что сейчас заданы)
          checklist: {
            done: settings.checklistOpen.filter((i) => (shiftRow.checklist?.open ?? []).includes(i)).length,
            total: settings.checklistOpen.length,
          },
        }
      : null,
    today: money.today,
    debts: {
      total: money.debts.total,
      customers: money.debts.customers,
      dueCount: money.debts.dueCount,
      // Погашения, которые ждут утверждения владельцем
      unapprovedCount: money.debts.unapprovedCount,
      unapprovedTotal: money.debts.unapprovedTotal,
    },
    lowStock: lowStock.rows[0].n,
  };
}

export async function todayBrief(user: AuthUser) {
  return await buildSummary(can(user, 'reports.view'), user.modules, user.businessId, seesShiftMoney(user));
}

/** Что части отраслей показывают рядом с отчётом за период (брони клуба); пульту — пустое */
async function partPeriods(f: ReportFilter, mods: readonly ModuleKey[], brief: boolean): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const p of reportParts()) {
    if (!p.period) continue;
    Object.assign(out, !brief && p.period.modules.every((m) => mods.includes(m)) ? await p.period.load(pool, f) : p.period.empty);
  }
  return out;
}

/** Полный отчёт: KPI, кассы по каналам, долги, направления, срезы; brief — пульту без сравнений */
export async function fullReport(q: Record<string, unknown>, brief: boolean, mods: ModuleKey[]) {
  const { filter, label } = await resolveFilter(q);
  const report = await buildReport(pool, filter, { brief });
  const head = { label, from: filter.from, to: filter.to, shiftId: filter.kind === 'shift' ? filter.shiftId : null };
  // Пульту достаточно итогов и часов: сравнение с прошлыми периодами там не показывают
  if (brief) return { ...head, ...report, compare: null, history: null, ...(await partPeriods(filter, mods, true)) };
  // Сравнение с предыдущим периодом той же длины (вчера, прошлая неделя, прошлый месяц)
  // и короткая история: несколько прошлых таких же периодов — для столбиков «как идёт торговля»
  let compare = null;
  let history: Array<{ from: Date; to: Date; revenue: number; netProfit: number; checks: number }> | null = null;
  if (filter.kind === 'range') {
    const len = filter.to.getTime() - filter.from.getTime();
    const days = Math.round(len / 86_400_000);
    const n = days <= 1 ? 7 : days <= 7 ? 4 : 6;
    const periods = Array.from({ length: n }, (_, i) => ({
      from: new Date(filter.from.getTime() - (n - 1 - i) * len),
      to: new Date(filter.to.getTime() - (n - 1 - i) * len),
    }));
    const nums = await Promise.all(periods.slice(0, -1).map((p) => coreNumbers(pool, { kind: 'range', ...p })));
    history = periods.map((p, i) => {
      const c = i < nums.length ? nums[i] : null;
      return {
        ...p,
        revenue: c ? c.revenue : report.kpi.revenue,
        netProfit: c ? c.netProfit : report.kpi.netProfit,
        checks: c ? c.checksCount : report.kpi.checksCount,
      };
    });
    const prev = nums[nums.length - 1];
    const prevChecks = prev.checksCount;
    const pct = (cur: number, was: number) => (was > 0 ? Math.round(((cur - was) / was) * 1000) / 10 : null);
    compare = {
      revenue: prev.revenue,
      netProfit: prev.netProfit,
      revenueDeltaPct: pct(report.kpi.revenue, prev.revenue),
      cashNet: prev.cash.net,
      cardNet: prev.card.net,
      expenses: prev.expenses,
      checks: prevChecks,
      avgCheck: prevChecks > 0 ? Math.round(prev.revenue / prevChecks) : 0,
    };
  }
  return { ...head, ...report, compare, history, ...(await partPeriods(filter, mods, false)) };
}

/** Детализация строки отчёта (раскрываемые строки) */
export async function reportLines(q: Record<string, unknown>, kind: string, opts: DetailOpts) {
  const { filter } = await resolveFilter(q);
  return reportDetails(pool, filter, kind, opts);
}

/** «Только что» на пульте: последние события за 12 часов — ядра и включённых отраслей */
export async function activityFeed(u: AuthUser, limit: number) {
  const on = (m: ModuleKey) => u.modules.includes(m);
  const who = `COALESCE(NULLIF(u.full_name, ''), u.username)`;
  const since = `now() - interval '12 hours'`;
  const parts: string[] = [];
  for (const p of reportParts()) parts.push(...(p.activity?.({ on, can: (perm) => can(u, perm), who, since, tz: config.businessTimezone }) ?? []));
  if (on('bar')) {
    // Отдельные продажи на кассе: товар на столе клуба или в номере — в событиях своей отрасли
    parts.push(`SELECT 'sale', sa.created_at, NULL, NULL,
                       (SELECT COALESCE(SUM(si.qty), 0)::int FROM sale_items si WHERE si.sale_id = sa.id), sa.total, sa.payment_method, ${who}
                FROM sales sa LEFT JOIN users u ON u.id = sa.created_by
                WHERE ${saleStandalone('sa')} AND sa.deleted_at IS NULL AND sa.created_at > ${since}`);
  }
  // Долги клиентов (имя и сумма) — только тем, кто и так видит должников
  if (on('debts') && (can(u, 'debts.manage') || can(u, 'reports.view'))) {
    parts.push(`SELECT 'repay', p.created_at, NULL, c.name, NULL, p.amount, p.method, ${who}
                FROM payments p JOIN debts d ON d.id = p.debt_id JOIN customers c ON c.id = d.customer_id
                LEFT JOIN users u ON u.id = p.created_by
                WHERE p.source = 'debt' AND p.voided_at IS NULL AND p.created_at > ${since}`);
    parts.push(`SELECT 'debt', d.created_at, NULL, c.name, NULL, d.amount, NULL, ${who}
                FROM debts d JOIN customers c ON c.id = d.customer_id LEFT JOIN users u ON u.id = d.created_by
                WHERE d.source = 'manual' AND d.voided_at IS NULL AND d.created_at > ${since}`);
  }
  if (on('expenses') && (can(u, 'reports.view') || can(u, 'expenses.manage'))) {
    parts.push(`SELECT 'expense', e.created_at, e.category, NULL, NULL, e.amount, e.payment_method, ${who}
                FROM expenses e LEFT JOIN users u ON u.id = e.created_by
                WHERE e.deleted_at IS NULL AND e.created_at > ${since}`);
  }
  if (!parts.length) return { rows: [] };
  // Типы колонок задаёт первая ветка UNION: пустая ветка с явными типами — иначе часть отрасли с NULL в начале
  // (салон без бара) делает колонку текстовой, и сумма следующей части уже не сходится по типу
  const typed = `SELECT NULL::text, NULL::timestamptz, NULL::text, NULL::text, NULL::int, NULL::bigint, NULL::text, NULL::text WHERE FALSE`;
  const { rows } = await query(
    `SELECT * FROM (${[typed, ...parts].map((x) => `(${x})`).join(' UNION ALL ')}) ev(kind, at, place, client, minutes, amount, method, by) ORDER BY at DESC LIMIT $1`,
    [limit],
  );
  return {
    rows: rows.map((r) => ({
      kind: r.kind,
      at: r.at,
      place: r.place ?? null,
      client: r.client ?? null,
      minutes: r.minutes === null ? null : Number(r.minutes),
      amount: r.amount === null ? null : Number(r.amount),
      method: r.method ?? null,
      by: r.by ?? null,
    })),
  };
}
