import { createHash, randomInt } from 'node:crypto';
import { pool, query } from '../../db/pool.js';
import { config } from '../../config.js';
import { num } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { ClubAppView, PcGuestView, PcHallView, PcHostView, PcSessionView, PcTopupView } from './pchall.types.js';

/**
 * ПК-зал глазами CRM: компьютерами клуба управляет отдельное приложение «Tillo для клубов» на самих ПК.
 * Владелец подключает его кодом из CRM (как кассу) и видит здесь компьютеры, их статусы и выручку.
 */

export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const CODE_MINUTES = 15;
/** Приложение шлёт «я на связи» раз в минуту — две пропущенные отметки значат «не на связи» */
export const ONLINE_MS = 2 * 60_000;

function appView(r: Record<string, unknown>): ClubAppView {
  const revoked = !!r.revoked_at;
  const lastSeen = (r.last_seen_at as Date | null) ?? null;
  return {
    id: r.id as number,
    name: r.name as string,
    status: revoked ? 'revoked' : r.token_hash ? 'active' : 'waiting',
    online: !revoked && !!lastSeen && Date.now() - lastSeen.getTime() < ONLINE_MS,
    pairExpires: r.pair_code_hash && r.pair_expires ? (r.pair_expires as Date).toISOString() : null,
    pairedAt: (r.paired_at as Date | null)?.toISOString() ?? null,
    lastSeenAt: lastSeen?.toISOString() ?? null,
    version: (r.app_version as string) ?? '',
    machine: (r.machine as string) ?? '',
    // Ключ приложения приходил с другого компьютера (кассу скопировали или переустановили): владелец решает, отключить ли приложение
    suspectMachine: (r.suspect_machine as string) || null,
    suspectAt: (r.suspect_at as Date | null)?.toISOString() ?? null,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export async function pcHallOverview(): Promise<PcHallView> {
  const [apps, pcs, today, topups, balances] = await Promise.all([
    query('SELECT * FROM club_apps WHERE business_id = app_business_id() ORDER BY (revoked_at IS NOT NULL), created_at DESC'),
    query<{ id: number; ext_id: string; name: string; zone: string; specs: string; status: PcHostView['status']; status_at: Date | null; app_name: string | null; seen: Date | null }>(
      `SELECT h.id, h.ext_id, h.name, h.zone, h.specs, h.status, h.status_at, a.name AS app_name, a.last_seen_at AS seen
       FROM pc_hosts h LEFT JOIN club_apps a ON a.id = h.app_id
       WHERE h.business_id = app_business_id() AND h.is_active
       ORDER BY h.zone`,
    ),
    // «Сегодня» — по часам клуба
    query<{ n: number; minutes: number; revenue: string }>(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(minutes), 0)::int AS minutes, COALESCE(SUM(amount - balance), 0)::bigint AS revenue
       FROM pc_sessions
       WHERE business_id = app_business_id()
         AND ended_at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1`,
      [config.businessTimezone],
    ),
    query<{ total: string }>(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END), 0)::bigint AS total
       FROM pc_topups
       WHERE business_id = app_business_id() AND at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1`,
      [config.businessTimezone],
    ),
    query<{ n: number; total: string }>(
      'SELECT COUNT(*)::int AS n, COALESCE(SUM(balance), 0)::bigint AS total FROM pc_guests WHERE business_id = app_business_id() AND balance > 0',
    ),
  ]);
  // Последние сданные смены кассы приложения: кто, сколько и сошлась ли касса
  const shifts = await query(
    `SELECT id, opened_at, closed_at, opened_by, closed_by, cash_start, cash_expected, cash_counted, discrepancy, cash_net, card_net, other_net,
            refunds, sessions, topups, payouts, note
     FROM pc_shifts WHERE business_id = app_business_id() ORDER BY closed_at DESC LIMIT 10`,
  );
  return {
    apps: apps.rows.map(appView),
    // «ПК 2» раньше «ПК 10»: сортировка по номеру, а не по тексту
    pcs: [...pcs.rows].sort((a, b) => a.zone.localeCompare(b.zone, 'ru') || a.name.localeCompare(b.name, 'ru', { numeric: true })).map((r) => ({
      id: r.id,
      extId: r.ext_id,
      name: r.name,
      zone: r.zone,
      specs: r.specs,
      // Приложение пропало со связи — статусам его компьютеров верить нельзя
      status: r.seen && Date.now() - r.seen.getTime() < ONLINE_MS ? r.status : 'offline',
      statusAt: r.status_at?.toISOString() ?? null,
      appName: r.app_name ?? '',
    })),
    today: {
      sessions: today.rows[0].n,
      minutes: today.rows[0].minutes,
      revenue: num(today.rows[0].revenue) + num(topups.rows[0].total),
      topups: num(topups.rows[0].total),
    },
    balances: { guests: balances.rows[0].n, total: num(balances.rows[0].total) },
    shifts: shifts.rows.map((r) => ({
      id: r.id,
      openedAt: r.opened_at.toISOString(),
      closedAt: r.closed_at.toISOString(),
      openedBy: r.opened_by,
      closedBy: r.closed_by,
      cashStart: num(r.cash_start),
      cashExpected: num(r.cash_expected),
      cashCounted: num(r.cash_counted),
      discrepancy: num(r.discrepancy),
      cashNet: num(r.cash_net),
      cardNet: num(r.card_net),
      otherNet: num(r.other_net),
      refunds: num(r.refunds),
      sessions: r.sessions,
      topups: num(r.topups),
      payouts: num(r.payouts),
      note: r.note,
    })),
  };
}

/** Новый код подключения: 6 цифр, уникален среди действующих кодов приложений всей системы */
async function issueCode(id: number): Promise<{ code: string; expiresAt: string }> {
  for (let i = 0; i < 8; i++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000);
    try {
      const r = await query('UPDATE club_apps SET pair_code_hash = $1, pair_expires = $2 WHERE id = $3 AND business_id = app_business_id()', [hash(code), expiresAt, id]);
      if (!r.rowCount) throw new HttpError(404, 'Приложение не найдено', 'NOT_FOUND');
      return { code, expiresAt: expiresAt.toISOString() };
    } catch (err) {
      if ((err as { code?: string }).code !== '23505') throw err;
    }
  }
  throw new HttpError(503, 'Не удалось выдать код — попробуйте ещё раз', 'CODE_BUSY');
}

export async function createApp(name: string, user: AuthUser) {
  const { rows } = await query<{ id: number }>('INSERT INTO club_apps (name, created_by) VALUES ($1, $2) RETURNING id', [name, user.id]);
  const code = await issueCode(rows[0].id);
  await audit(pool, user.id, 'pchall.app.create', 'club_app', rows[0].id, null, { name });
  return { id: rows[0].id, ...code };
}

/** Переустановили программу или сменили компьютер администратора — новый код; прежний ключ перестаёт действовать */
export async function newAppCode(id: number, user: AuthUser) {
  await query('UPDATE club_apps SET token_hash = NULL, revoked_at = NULL WHERE id = $1 AND business_id = app_business_id()', [id]);
  const code = await issueCode(id);
  await audit(pool, user.id, 'pchall.app.code', 'club_app', id);
  return { id, ...code };
}

export async function renameApp(id: number, name: string, user: AuthUser) {
  const r = await query('UPDATE club_apps SET name = $1 WHERE id = $2 AND business_id = app_business_id()', [name, id]);
  if (!r.rowCount) throw new HttpError(404, 'Приложение не найдено', 'NOT_FOUND');
  await audit(pool, user.id, 'pchall.app.rename', 'club_app', id, null, { name });
  return pcHallOverview();
}

export async function revokeApp(id: number, user: AuthUser) {
  const r = await query(
    'UPDATE club_apps SET revoked_at = now(), token_hash = NULL, pair_code_hash = NULL WHERE id = $1 AND business_id = app_business_id() AND revoked_at IS NULL',
    [id],
  );
  if (!r.rowCount) throw new HttpError(404, 'Приложение не найдено или уже отключено', 'NOT_FOUND');
  await audit(pool, user.id, 'pchall.app.revoke', 'club_app', id);
  return pcHallOverview();
}

export async function listPcSessions(from?: string, to?: string): Promise<PcSessionView[]> {
  const params: unknown[] = [];
  const cond: string[] = ['business_id = app_business_id()'];
  if (from) cond.push(`ended_at >= $${params.push(from)}`);
  if (to) cond.push(`ended_at < $${params.push(to)}`);
  const { rows } = await query<Record<string, unknown>>(
    `SELECT id, ext_id, pc_name, customer_name, started_at, ended_at, minutes, amount, discount, cash, card, other, balance, operator, tariff
     FROM pc_sessions WHERE ${cond.join(' AND ')} ORDER BY ended_at DESC LIMIT 200`,
    params,
  );
  return rows.map((r) => ({
    id: r.id as number,
    extId: r.ext_id as string,
    pcName: r.pc_name as string,
    customerName: r.customer_name as string,
    startedAt: (r.started_at as Date).toISOString(),
    endedAt: (r.ended_at as Date).toISOString(),
    minutes: r.minutes as number,
    amount: num(r.amount),
    discount: num(r.discount),
    cash: num(r.cash),
    card: num(r.card),
    other: num(r.other),
    balance: num(r.balance),
    operator: r.operator as string,
    tariff: r.tariff as string,
  }));
}

/** Пополнения баланса и возвраты остатка — новые сверху */
export async function listPcTopups(from?: string, to?: string): Promise<PcTopupView[]> {
  const params: unknown[] = [];
  const cond: string[] = ['business_id = app_business_id()'];
  if (from) cond.push(`at >= $${params.push(from)}`);
  if (to) cond.push(`at < $${params.push(to)}`);
  const { rows } = await query<Record<string, unknown>>(
    `SELECT id, ext_id, kind, guest_name, amount, bonus, cash, card, other, operator, note, at
     FROM pc_topups WHERE ${cond.join(' AND ')} ORDER BY at DESC LIMIT 200`,
    params,
  );
  return rows.map((r) => ({
    id: r.id as number,
    extId: r.ext_id as string,
    kind: r.kind as PcTopupView['kind'],
    guestName: r.guest_name as string,
    amount: num(r.amount),
    bonus: num(r.bonus),
    cash: num(r.cash),
    card: num(r.card),
    other: num(r.other),
    operator: r.operator as string,
    note: r.note as string,
    at: (r.at as Date).toISOString(),
  }));
}

/** Гости с деньгами на балансе — у кого больше, тот выше */
export async function listPcGuests(): Promise<PcGuestView[]> {
  const { rows } = await query<{ id: number; name: string; phone: string; balance: string; balance_at: Date | null }>(
    'SELECT id, name, phone, balance, balance_at FROM pc_guests WHERE business_id = app_business_id() AND balance > 0 ORDER BY balance DESC, id LIMIT 200',
  );
  return rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, balance: num(r.balance), balanceAt: r.balance_at?.toISOString() ?? null }));
}
