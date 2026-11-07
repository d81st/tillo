import { Router } from 'express';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { config } from '../../config.js';
import { withTx, num, setReason } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { todayInClubTz } from '../../lib/clock.js';
import { sessionBarSales } from '../sessions/service.js';

export const listRouter = Router();

/** Список продаж: без права на отчёты — только за сегодня */
listRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const conditions: string[] = ['s.deleted_at IS NULL'];

    if (!can(req.user, 'reports.view')) {
      conditions.push(`(s.created_at AT TIME ZONE ${p(config.clubTimezone)})::date = ${p(todayInClubTz())}::date`);
    } else {
      const from = typeof req.query.from === 'string' ? req.query.from : null;
      const to = typeof req.query.to === 'string' ? req.query.to : null;
      if (from) conditions.push(`s.created_at >= ${p(from)}::timestamptz`);
      if (to) conditions.push(`s.created_at < ${p(to)}::timestamptz`);
      if (!from && !to) {
        conditions.push(`(s.created_at AT TIME ZONE ${p(config.clubTimezone)})::date = ${p(todayInClubTz())}::date`);
      }
    }
    if (req.query.shiftId) conditions.push(`s.shift_id = ${p(Number(req.query.shiftId))}`);
    const limit = Math.min(Number(req.query.limit ?? 100) || 100, 300);

    // Позиции агрегируются внутри своего чека (GROUP BY s.id) — s.total не суммируется
    const { rows } = await query(
      `SELECT s.id, s.created_at, s.total, s.payment_method, s.session_id, s.note, s.created_by AS created_by_id,
              u.username AS created_by, u.full_name AS created_by_name,
              st.name AS station_name, c.name AS customer_name, sh.status AS shift_status,
              (SELECT COALESCE(SUM(r.total), 0) FROM sale_returns r WHERE r.sale_id = s.id) AS returned,
              COALESCE(
                json_agg(json_build_object('name', si.product_name, 'qty', si.qty, 'amount', si.amount, 'qtyUnit', si.qty_unit)
                         ORDER BY si.id) FILTER (WHERE si.id IS NOT NULL),
                '[]'
              ) AS items
       FROM sales s
       JOIN users u ON u.id = s.created_by
       LEFT JOIN sessions se ON se.id = s.session_id
       LEFT JOIN stations st ON st.id = se.station_id
       LEFT JOIN customers c ON c.id = s.customer_id
       LEFT JOIN shifts sh ON sh.id = s.shift_id
       LEFT JOIN sale_items si ON si.sale_id = s.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY s.id, u.username, u.full_name, st.name, c.name, sh.status
       ORDER BY s.created_at DESC
       LIMIT ${p(limit)}`,
      params,
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        total: num(r.total),
        paymentMethod: r.payment_method,
        sessionId: r.session_id,
        stationName: r.station_name,
        customerName: r.customer_name,
        note: r.note,
        createdBy: r.created_by_name || r.created_by,
        createdById: r.created_by_id,
        editable: r.shift_status === 'open' && (r.session_id === null || r.payment_method === null) && num(r.returned) === 0,
        // Сколько вернули покупателю по этому чеку
        returned: num(r.returned),
        items: r.items,
      })),
    );
  }),
);

/** Товары, висящие на конкретной активной сессии */
listRouter.get(
  '/session/:sessionId(\\d+)',
  asyncHandler(async (req, res) => {
    const sessionId = parseId(req.params.sessionId);
    res.json(await sessionBarSales(pool, sessionId));
  }),
);

/** Удаление продажи: работник — только свою и в первые 5 минут, с правом session.void — любую в открытой смене */
listRouter.delete(
  '/:id(\\d+)',
  requirePerm('bar.sell', 'session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const user = req.user!;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';

    await withTx(async (client) => {
      const cur = await client.query<{
        created_at: Date; created_by: number; shift_id: number | null; deleted_at: Date | null;
        session_id: number | null; visit_id: number | null; payment_method: string | null; total: string; shift_status: string | null;
      }>(
        `SELECT s.created_at, s.created_by, s.shift_id, s.deleted_at, s.session_id, s.visit_id, s.payment_method, s.total,
                sh.status AS shift_status
         FROM sales s LEFT JOIN shifts sh ON sh.id = s.shift_id
         WHERE s.id = $1 FOR UPDATE OF s`,
        [id],
      );
      const s = cur.rows[0];
      if (!s || s.deleted_at) throw new HttpError(404, 'Продажа не найдена');

      if (!can(user, 'session.void')) {
        if (s.created_by !== user.id) throw new HttpError(403, 'Можно удалить только свою продажу');
        const ageMs = Date.now() - new Date(s.created_at).getTime();
        if (ageMs > 5 * 60 * 1000) {
          throw new HttpError(403, 'Удалить продажу старше 5 минут может только администратор');
        }
      }
      if (s.shift_id !== null && s.shift_status !== 'open') {
        throw new HttpError(400, 'Продажа уже вошла в сданную смену');
      }
      if (s.session_id !== null && s.payment_method !== null) {
        throw new HttpError(400, 'Продажа оплачена вместе с сессией — удалить нельзя');
      }
      if (s.visit_id !== null && s.payment_method !== null) {
        throw new HttpError(400, 'Товар оплачен вместе с визитом — удалить нельзя');
      }
      // По чеку уже был возврат — деньги и товар ушли отдельной операцией, удалить чек целиком нельзя
      const ret = await client.query('SELECT 1 FROM sale_returns WHERE sale_id = $1 LIMIT 1', [id]);
      if (ret.rowCount) throw new HttpError(400, 'По чеку уже оформлен возврат — удалить его нельзя', 'HAS_RETURNS');

      await client.query('UPDATE sales SET deleted_at = now(), deleted_by = $1 WHERE id = $2', [user.id, id]);
      // Возврат на склад, аннулирование оплаты и долга этой продажи
      const items = await client.query<{ product_id: number; qty: number; unit_cost: number }>(
        `SELECT si.product_id, si.qty, si.unit_cost FROM sale_items si
         JOIN products p ON p.id = si.product_id
         WHERE si.sale_id = $1 AND EXISTS (SELECT 1 FROM stock_moves m WHERE m.sale_id = $1 AND m.product_id = si.product_id)`,
        [id],
      );
      for (const it of items.rows) {
        await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2', [it.qty, it.product_id]);
        await client.query(
          `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by)
           VALUES ($1, $2, 'sale_cancel', $3, $4, $5)`,
          [it.product_id, it.qty, id, it.unit_cost, user.id],
        );
      }
      await setReason(client, `Чек #${id} удалён${reason ? `: ${reason}` : ''}`);
      await client.query('UPDATE payments SET voided_at = now() WHERE sale_id = $1 AND voided_at IS NULL', [id]);
      await client.query('UPDATE debts SET voided_at = now() WHERE sale_id = $1 AND voided_at IS NULL', [id]);
      await audit(client, user.id, 'sale.delete', 'sale', id, { total: num(s.total) }, null, reason);
    });
    res.json({ ok: true });
  }),
);
