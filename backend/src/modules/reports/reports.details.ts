import type { Db } from '../../core/db.js';
import { num } from '../../core/db.js';
import { where, SETTLED_SALES, type ReportFilter } from './reports.filter.js';

/** Детализация строки отчёта: операции, из которых состоит сумма */
export async function reportDetails(db: Db, f: ReportFilter, kind: string, opts: { method?: string; source?: string; category?: string; zone?: string }) {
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
      // Возврат переплаты за обучение — в строке «Оплата обучения», не в общих возвратах
      if (opts.source === 'refund') conds.push(`p.kind = 'refund' AND p.source <> 'tuition'`);
      else if (opts.source === 'tuition') conds.push(`p.source = 'tuition'`);
      else if (opts.source === 'stay_prepaid' || opts.source === 'prepaid') conds.push(`((p.source = 'stay' AND p.sale_id IS NULL) OR p.source = 'membership') AND p.kind <> 'refund'`);
      else if (opts.source === 'stay') conds.push(`p.source = 'stay' AND p.sale_id IS NOT NULL AND p.kind <> 'refund'`);
      else if (opts.source) conds.push(`p.source = ${add(opts.source)} AND p.kind <> 'refund'`);
      const { rows } = await db.query(
        `SELECT p.id, p.created_at, p.amount, p.method, p.source, p.kind, p.session_id, p.sale_id, p.debt_id, p.note,
                st.name AS station_name, COALESCE(c.name, mc.name, sc.name, gc.name, NULLIF(g.recipient_name, '')) AS customer_name, t.name AS tournament_name,
                sp.name AS salon_pass_name, g.code AS salon_gift_code, sch.name AS student_name, sg.name AS school_group,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM payments p
         LEFT JOIN sessions se ON se.id = p.session_id
         LEFT JOIN stations st ON st.id = se.station_id
         LEFT JOIN debts d ON d.id = p.debt_id
         LEFT JOIN customers c ON c.id = d.customer_id
         LEFT JOIN customer_memberships cm ON cm.id = p.membership_id
         LEFT JOIN customers mc ON mc.id = cm.customer_id
         LEFT JOIN customer_salon_passes sp ON sp.id = p.salon_pass_id
         LEFT JOIN customers sc ON sc.id = sp.customer_id
         LEFT JOIN salon_gift_cards g ON g.id = p.salon_gift_id
         LEFT JOIN customers gc ON gc.id = g.buyer_customer_id
         LEFT JOIN tournaments t ON t.id = p.tournament_id
         LEFT JOIN school_enrollments se2 ON se2.id = p.school_enrollment_id
         LEFT JOIN customers sch ON sch.id = se2.customer_id
         LEFT JOIN school_groups sg ON sg.id = se2.group_id
         LEFT JOIN users u ON u.id = p.created_by
         WHERE ${conds.join(' AND ')}
         ORDER BY p.created_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.created_at,
        amount: num(r.amount),
        title:
          r.source === 'membership'
            ? r.salon_gift_code
              ? `${r.kind === 'refund' ? 'Возврат сертификата' : 'Сертификат'} ${r.salon_gift_code} · ${r.customer_name ?? ''}`
              : `${r.kind === 'refund' ? 'Возврат за абонемент' : 'Абонемент'}${r.salon_pass_name ? ` «${r.salon_pass_name}»` : ''} · ${r.customer_name ?? ''}`
            : r.source === 'tip'
              ? `Чаевые, чек #${r.sale_id}`
              : r.source === 'tuition'
              ? `${r.kind === 'refund' ? 'Возврат за обучение' : 'Обучение'} · ${r.student_name ?? ''} · ${r.school_group ?? ''}`
              : r.source === 'tournament'
              ? `${r.kind === 'refund' ? 'Возврат взноса' : 'Взнос'} · турнир «${r.tournament_name ?? ''}»`
              : r.kind === 'refund'
            ? `Возврат · ${r.station_name ?? 'сессия'} #${r.session_id}`
            : r.source === 'session'
              ? `${r.kind === 'prepaid' ? 'Предоплата' : 'Сессия'} #${r.session_id} · ${r.station_name ?? ''}`
              : r.source === 'sale'
                ? `Бар, чек #${r.sale_id}`
                : r.source === 'stay'
                  ? `${r.sale_id ? 'Выезд' : 'Предоплата'}, чек гостиницы${r.sale_id ? ` #${r.sale_id}` : ''}`
                  : `Погашение долга · ${r.customer_name ?? ''}`,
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
    case 'sessions': {
      const conds = [w.sessions];
      if (opts.zone !== undefined) conds.push(`st.zone = ${add(opts.zone)}`);
      const { rows } = await db.query(
        `SELECT se.id, se.ended_at, se.amount_final, se.minutes, se.discount_amount, se.discount_reason, st.name AS station_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM sessions se JOIN stations st ON st.id = se.station_id LEFT JOIN users u ON u.id = se.closed_by
         WHERE ${conds.join(' AND ')} ORDER BY se.ended_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.ended_at,
        amount: num(r.amount_final),
        title: `${r.station_name} · сессия #${r.id}`,
        subtitle: `${r.minutes ?? 0} мин · ${r.user_name ?? ''}`,
      }));
    }
    case 'discounts': {
      const { rows } = await db.query(
        `SELECT se.id, se.ended_at, se.discount_amount, se.discount_reason, st.name AS station_name,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name
         FROM sessions se JOIN stations st ON st.id = se.station_id LEFT JOIN users u ON u.id = se.closed_by
         WHERE ${w.sessions} AND se.discount_amount > 0 ORDER BY se.ended_at DESC LIMIT 300`,
        params,
      );
      return rows.map((r) => ({
        id: r.id,
        at: r.ended_at,
        amount: -num(r.discount_amount),
        title: `${r.station_name} #${r.id} · ${r.discount_reason}`,
        subtitle: r.user_name ?? '',
      }));
    }
    case 'bar': {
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
