import type { Db } from '../lib/db.js';
import { num } from '../lib/db.js';
import { where, SETTLED_SALES, type ReportFilter } from './reports.filter.js';
import { paymentLines, reportParts, type DetailOpts, type DetailRow, type PaymentLine } from './reports.parts.js';

const lineCond = (l: PaymentLine) => `(p.source = '${l.source}'${l.when ? ` AND (${l.when})` : ''})`;

/**
 * Какие оплаты показать в раскрытии строки кассы (?source=): строка отрасли — по её описанию в части отчёта
 * (ключ раскрытия, source или строка кассы), «Возвраты» — все возвраты, кроме тех, что остаются в своей строке.
 */
function sourceCond(source: string, add: (v: unknown) => string): string {
  const lines = paymentLines();
  const inside = lines.filter((l) => l.refundsInside);
  if (source === 'refund') return inside.length ? `p.kind = 'refund' AND NOT (${inside.map(lineCond).join(' OR ')})` : `p.kind = 'refund'`;
  const own = lines.filter((l) => (l.detailKey ?? l.source) === source || l.channel === source);
  if (!own.length) return `p.source = ${add(source)} AND p.kind <> 'refund'`;
  const cond = `(${own.map(lineCond).join(' OR ')})`;
  return own.every((l) => l.refundsInside) ? cond : `${cond} AND p.kind <> 'refund'`;
}

/** Подпись оплаты ядра: бар, погашение долга */
function coreTitle(r: Record<string, any>): string {
  if (r.source === 'sale') return r.kind === 'refund' ? `Возврат товара, чек #${r.sale_id}` : `Бар, чек #${r.sale_id}`;
  if (r.source === 'debt') return `Погашение долга · ${r.customer_name ?? ''}`;
  return `${r.kind === 'refund' ? 'Возврат' : 'Оплата'} #${r.id}`;
}

/** Детализация строки отчёта: операции, из которых состоит сумма. Строки отраслей раскрывают их части отчёта */
export async function reportDetails(db: Db, f: ReportFilter, kind: string, opts: DetailOpts): Promise<DetailRow[]> {
  const own = reportParts().find((p) => p.details?.[kind]);
  if (own) return own.details![kind](db, f, opts);
  const w = where(f);
  const p2 = w.params.slice(0, f.kind === 'shift' ? 1 : 2);
  const params = [...p2];
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  switch (kind) {
    case 'payments': {
      const conds = [`p.voided_at IS NULL`, w.payments];
      if (opts.method === 'cash') conds.push(`p.method = 'cash'`);
      if (opts.method === 'card') conds.push(`p.method IN ('card', 'transfer')`);
      if (opts.source) conds.push(sourceCond(opts.source, add));
      const parts = reportParts().flatMap((p) => (p.paymentRows ? [p.paymentRows] : []));
      const customer = ['c.name', ...parts.flatMap((r) => (r.customer ? [r.customer] : []))].join(', ');
      const selects = parts.flatMap((r) => (r.select ? [`${r.select},`] : [])).join('\n');
      const { rows } = await db.query(
        `SELECT p.id, p.created_at, p.amount, p.method, p.source, p.kind, p.sale_id, p.debt_id, p.note,
                COALESCE(${customer}) AS customer_name,
                ${selects}
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM payments p
         LEFT JOIN debts d ON d.id = p.debt_id
         LEFT JOIN customers c ON c.id = d.customer_id
         ${parts.map((r) => r.joins).join('\n')}
         LEFT JOIN users u ON u.id = p.created_by
         WHERE ${conds.join(' AND ')}
         ORDER BY p.created_at DESC, p.id DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        amount: num(r.amount),
        title: parts.reduce<string | null>((t, x) => t ?? x.title(r), null) ?? coreTitle(r),
        subtitle: `${r.method === 'cash' ? 'Наличные' : r.method === 'online' ? 'Онлайн' : 'Карта'} · ${r.user_name ?? ''}`,
      }));
    }
    case 'expenses': {
      const conds = [`e.deleted_at IS NULL`, w.expenses];
      if (opts.method) conds.push(`e.payment_method = ${add(opts.method)}`);
      if (opts.category) conds.push(`e.category = ${add(opts.category)}`);
      const { rows } = await db.query(
        `SELECT e.id, e.created_at, e.amount, e.category, e.payment_method, e.comment,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM expenses e LEFT JOIN users u ON u.id = e.created_by
         WHERE ${conds.join(' AND ')} ORDER BY e.created_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        amount: -num(r.amount),
        title: r.comment || r.category,
        subtitle: `${r.payment_method === 'cash' ? 'Наличные' : 'Карта'} · ${r.user_name ?? ''}`,
        category: r.category,
      }));
    }
    case 'debts': {
      // Долг из сессии клуба (debts.session_id) — связь отрасли в таблице ядра, уйдёт на шаге 4 плана
      const conds = [`d.voided_at IS NULL`, w.debts];
      if (opts.source) conds.push(`d.source = ${add(opts.source)}`);
      const { rows } = await db.query(
        `SELECT d.id, d.created_at, d.amount, d.source, d.reason, d.session_id, d.sale_id, c.name AS customer_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM debts d JOIN customers c ON c.id = d.customer_id LEFT JOIN users u ON u.id = d.created_by
         WHERE ${conds.join(' AND ')} ORDER BY d.created_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        amount: num(r.amount),
        title: `${r.customer_name} · ${r.reason || (r.source === 'session' ? `сессия #${r.session_id}` : r.source === 'sale' ? `бар, чек #${r.sale_id}` : 'долг')}`,
        subtitle: r.user_name ?? '',
      }));
    }
    case 'bar': {
      // Продажа на столе клуба (sales.session_id) — связь отрасли в таблице ядра, уйдёт на шаге 4 плана
      const { rows } = await db.query(
        `SELECT s.id, COALESCE(se.ended_at, s.created_at) AS at, s.total, s.session_id, st.name AS station_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name,
                (SELECT string_agg(si.product_name || CASE WHEN si.qty_unit = 1000 THEN ' ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM TO_CHAR(si.qty / 1000.0, 'FM999990.000'))) || ' кг' ELSE '×' || si.qty END, ', ' ORDER BY si.id) FROM sale_items si WHERE si.sale_id = s.id) AS items
         FROM sales s LEFT JOIN sessions se ON se.id = s.session_id
         LEFT JOIN stations st ON st.id = se.station_id LEFT JOIN users u ON u.id = s.created_by
         WHERE ${SETTLED_SALES} AND s.stay_id IS NULL AND ${w.sales} ORDER BY at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.at,
        amount: num(r.total),
        title: r.items ?? `Чек #${r.id}`,
        subtitle: `${r.session_id ? `на ${r.station_name}` : 'касса'} · ${r.user_name ?? ''}`,
      }));
    }
    default:
      return [];
  }
}
