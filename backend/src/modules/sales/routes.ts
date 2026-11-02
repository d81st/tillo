import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, authRequired, can, requirePerm } from '../../middleware/auth.js';
import { config } from '../../config.js';
import { withTx, num, setReason } from '../../lib/db.js';
import { requireOpenShift } from '../../lib/shift.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { getSettings } from '../../lib/settings.js';
import { audit } from '../../lib/audit.js';
import { todayInClubTz } from '../../lib/clock.js';
import { sessionBarSales } from '../sessions/service.js';
import { lineAmount, qtyText } from '../products/routes.js';

export const salesRouter = Router();
salesRouter.use(authRequired, requireModule('bar'));

const createSchema = z
  .object({
    items: z
      // qty — штуки (до 99) или граммы для товара на вес (до 100 кг)
      .array(z.object({ productId: z.number().int(), qty: z.number().int().min(1).max(100_000) }))
      .min(1, 'Корзина пуста'),
    // Либо оплата сразу (settlement), либо привязка к активной сессии (оплатят при закрытии)
    sessionId: z.number().int().optional(),
    // Салон: товар в чек визита — оплатят вместе с услугами
    visitId: z.number().int().optional(),
    settlement: settlementSchema.optional(),
    paymentMethod: z.enum(['cash', 'card', 'transfer']).optional(), // совместимость со старым клиентом
    note: z.string().max(300).optional().default(''),
  })
  .refine((d) => !!(d.sessionId || d.visitId) !== !!(d.settlement || d.paymentMethod) && !(d.sessionId && d.visitId), {
    message: 'Выберите оплату или точку (что-то одно)',
    path: ['sessionId'],
  });

salesRouter.post(
  '/',
  requirePerm('bar.sell', 'visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const b = parseBody(createSchema, req.body);
    const user = req.user!;
    // Без визита — обычная продажа бара; в чек визита — администратор салона или мастер в свой визит
    if (!b.visitId) assertPerm(user, 'bar.sell', 'Недостаточно прав для этого действия');

    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      if (b.sessionId) {
        const s = await client.query(`SELECT 1 FROM sessions WHERE id = $1 AND status = 'active' FOR UPDATE`, [b.sessionId]);
        if (!s.rowCount) throw new HttpError(400, 'На этой точке нет активной сессии', 'NOT_ACTIVE');
      }
      if (b.visitId) {
        if (!user.modules.includes('salon')) throw new HttpError(403, 'Модуль «Салон» выключен', 'MODULE_OFF');
        const v = await client.query<{ master_id: number | null }>(
          `SELECT master_id FROM visits WHERE id = $1 AND status IN ('booked', 'waiting', 'in_service', 'finished') FOR UPDATE`,
          [b.visitId],
        );
        if (!v.rowCount) throw new HttpError(400, 'Визит уже оплачен или отменён', 'NOT_ACTIVE');
        if (!can(user, 'visits.manage') && !can(user, 'bar.sell') && v.rows[0].master_id !== user.id) {
          throw new HttpError(403, 'Можно добавлять товары только в свой визит', 'FORBIDDEN');
        }
      }
      const settings = await getSettings(client);

      // Цены и себестоимость — из базы (работник не может подменить цену); строки блокируются для склада
      const qtyById = new Map<number, number>();
      for (const it of b.items) qtyById.set(it.productId, (qtyById.get(it.productId) ?? 0) + it.qty);
      const prods = await client.query<{
        id: number; name: string; price: number; cost_price: number; is_active: boolean;
        track_stock: boolean; stock_qty: number; low_stock_threshold: number; by_weight: boolean;
      }>(
        `SELECT id, name, price, cost_price, is_active, track_stock, stock_qty, low_stock_threshold, by_weight
         FROM products WHERE id = ANY($1::int[]) FOR UPDATE`,
        [[...qtyById.keys()]],
      );
      const byId = new Map(prods.rows.map((p) => [p.id, p]));

      let total = 0;
      const lines: Array<{ p: (typeof prods.rows)[number]; qty: number; amount: number }> = [];
      for (const [pid, qty] of qtyById) {
        const p = byId.get(pid);
        if (!p) throw new HttpError(400, 'Товар не найден');
        if (!p.is_active) throw new HttpError(400, `Товар «${p.name}» недоступен`);
        if (!p.by_weight && qty > 99) throw new HttpError(400, `«${p.name}»: не больше 99 шт за раз`, 'VALIDATION', 'items');
        // Продают только то, что есть на баре: в минус не уходим никогда
        if (p.track_stock && p.stock_qty < qty) {
          const where = settings.separateWarehouse ? 'на баре' : 'в наличии';
          throw new HttpError(
            409,
            p.stock_qty <= 0 ? `«${p.name}»: ${where} нет${settings.separateWarehouse ? ' — выдайте со склада' : ''}` : `«${p.name}»: ${where} только ${qtyText(p.stock_qty, p.by_weight)}`,
            'OUT_OF_STOCK',
          );
        }
        const amount = lineAmount(p.price, qty, p.by_weight);
        total += amount;
        lines.push({ p, qty, amount });
      }

      const sale = await client.query<{ id: number; created_at: Date }>(
        `INSERT INTO sales (created_by, session_id, payment_method, total, note, shift_id, visit_id)
         VALUES ($1, $2, NULL, $3, $4, $5, $6) RETURNING id, created_at`,
        [user.id, b.sessionId ?? null, total, b.note, shift.id, b.visitId ?? null],
      );
      const saleId = sale.rows[0].id;

      for (const l of lines) {
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost, qty_unit)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [saleId, l.p.id, l.p.name, l.p.price, l.qty, l.amount, l.p.cost_price, l.p.by_weight ? 1000 : 1],
        );
        if (l.p.track_stock) {
          await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [l.qty, l.p.id]);
          await client.query(
            `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by)
             VALUES ($1, $2, 'sale', $3, $4, $5)`,
            [l.p.id, -l.qty, saleId, l.p.cost_price, user.id],
          );
        }
      }

      let paymentMethod: string | null = null;
      let debtAmount = 0;
      if (!b.sessionId && !b.visitId) {
        let settlement = b.settlement ?? { payments: [] };
        if (!b.settlement && b.paymentMethod) {
          settlement = { payments: total > 0 ? [{ method: b.paymentMethod === 'transfer' ? 'card' : b.paymentMethod, amount: total }] : [] };
        }
        const r = await settle(client, {
          due: total,
          settlement,
          source: 'sale',
          saleId,
          user,
          shiftId: shift.id,
          debtReason: 'Бар',
        });
        paymentMethod = r.label;
        debtAmount = r.debtAmount;
        await client.query('UPDATE sales SET payment_method = $1, customer_id = $2 WHERE id = $3', [
          r.label,
          r.customerId,
          saleId,
        ]);
      }
      return { id: saleId, total, createdAt: sale.rows[0].created_at, paymentMethod, debtAmount };
    });

    res.status(201).json({ id: out.id, total: out.total, createdAt: out.createdAt, paymentMethod: out.paymentMethod, debtAmount: out.debtAmount });
  }),
);

/** Список продаж: без права на отчёты — только за сегодня */
salesRouter.get(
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
salesRouter.get(
  '/session/:sessionId(\\d+)',
  asyncHandler(async (req, res) => {
    const sessionId = parseId(req.params.sessionId);
    res.json(await sessionBarSales(pool, sessionId));
  }),
);

/** Удаление продажи: работник — только свою и в первые 5 минут, с правом session.void — любую в открытой смене */
salesRouter.delete(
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

/* ============================== Возврат товара покупателем ============================== */

/** Почему по чеку нельзя оформить возврат (null — можно) */
async function returnBlocker(db: { query: typeof query }, s: { deleted_at: Date | null; payment_method: string | null; session_id: number | null; visit_id: number | null; id: number }): Promise<string | null> {
  if (s.deleted_at) return 'Чек удалён';
  if (s.payment_method === null) return 'Чек ещё не оплачен';
  if (s.session_id !== null) return 'Товар оплачен вместе с игрой — возврат через администратора';
  if (s.visit_id !== null) return 'Товар оплачен вместе с визитом — возврат через администратора';
  // Чек в долг: пока долг не закрыт, деньги из кассы не отдаём — сначала примите оплату долга или спишите его
  const debt = await db.query<{ rem: string }>(
    `SELECT COALESCE(SUM(d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0)), 0) AS rem
     FROM debts d WHERE d.sale_id = $1 AND d.voided_at IS NULL`,
    [s.id],
  );
  if (num(debt.rows[0].rem) > 0) return 'Чек частично в долг — сначала примите оплату долга или спишите его';
  return null;
}

const RETURN_DAYS = 30;

/** Найти чек для возврата: по номеру (#123) или названию товара — оплаченные чеки кассы за 30 дней */
salesRouter.get(
  '/returnable',
  // Найти и посмотреть — и тем, кто видит отчёты (владелец: только просмотр); оформить возврат — sales.refund
  requirePerm('sales.refund', 'reports.view'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^#/, '') : '';
    const params: unknown[] = [RETURN_DAYS];
    let cond = '';
    if (/^\d{1,9}$/.test(q)) {
      params.push(Number(q));
      cond = `AND s.id = $${params.length}`;
    } else if (q) {
      params.push(`%${q.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
      cond = `AND EXISTS (SELECT 1 FROM sale_items x WHERE x.sale_id = s.id AND LOWER(x.product_name) LIKE $${params.length})`;
    }
    const { rows } = await query(
      `SELECT s.id, s.created_at, s.total, s.payment_method,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by,
              (SELECT COALESCE(SUM(r.total), 0) FROM sale_returns r WHERE r.sale_id = s.id) AS returned,
              (SELECT json_agg(json_build_object('name', si.product_name, 'qty', si.qty, 'qtyUnit', si.qty_unit) ORDER BY si.id)
                 FROM sale_items si WHERE si.sale_id = s.id) AS items
       FROM sales s JOIN users u ON u.id = s.created_by
       WHERE s.deleted_at IS NULL AND s.payment_method IS NOT NULL AND s.session_id IS NULL AND s.visit_id IS NULL
         AND s.created_at > now() - make_interval(days => $1) ${cond}
       ORDER BY s.created_at DESC LIMIT 30`,
      params,
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        total: num(r.total),
        paymentMethod: r.payment_method,
        createdBy: r.created_by,
        returned: num(r.returned),
        items: r.items ?? [],
      })),
    );
  }),
);

/** Чек для возврата: позиции, сколько уже вернули и сколько ещё можно */
salesRouter.get(
  '/:id(\\d+)/return-info',
  requirePerm('sales.refund', 'reports.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const s = (
      await query<{ id: number; created_at: Date; total: string; payment_method: string | null; session_id: number | null; visit_id: number | null; deleted_at: Date | null }>(
        'SELECT id, created_at, total, payment_method, session_id, visit_id, deleted_at FROM sales WHERE id = $1',
        [id],
      )
    ).rows[0];
    if (!s) throw new HttpError(404, 'Чек не найден');
    const items = await query(
      `SELECT si.id, si.product_id, si.product_name, si.qty, si.qty_unit, si.amount, si.returned_qty,
              COALESCE((SELECT SUM(ri.amount) FROM sale_return_items ri WHERE ri.sale_item_id = si.id), 0) AS refunded
       FROM sale_items si WHERE si.sale_id = $1 ORDER BY si.id`,
      [id],
    );
    const returns = await query(
      `SELECT r.id, r.created_at, r.total, r.method, r.reason, COALESCE(NULLIF(u.full_name, ''), u.username) AS by
       FROM sale_returns r LEFT JOIN users u ON u.id = r.created_by WHERE r.sale_id = $1 ORDER BY r.id`,
      [id],
    );
    const old = Date.now() - new Date(s.created_at).getTime() > RETURN_DAYS * 86400_000;
    res.json({
      id: s.id,
      createdAt: s.created_at,
      total: num(s.total),
      paymentMethod: s.payment_method,
      blocker: old ? `Чеку больше ${RETURN_DAYS} дней` : await returnBlocker(pool, s),
      items: items.rows.map((r) => ({
        id: r.id,
        productId: r.product_id,
        name: r.product_name,
        qty: r.qty,
        qtyUnit: r.qty_unit,
        amount: num(r.amount),
        returnedQty: r.returned_qty,
        refunded: num(r.refunded),
      })),
      returns: returns.rows.map((r) => ({ id: r.id, createdAt: r.created_at, total: num(r.total), method: r.method, reason: r.reason, by: r.by })),
    });
  }),
);

/**
 * Возврат: выбранные позиции (штуки или граммы) — деньги из кассы текущей смены, товар на полку или в брак.
 * Сумма — пропорционально тому, что покупатель заплатил за позицию (со скидкой чека); последние единицы — остаток точно.
 */
salesRouter.post(
  '/:id(\\d+)/returns',
  requirePerm('sales.refund'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      z.object({
        items: z
          .array(z.object({ saleItemId: z.number().int(), qty: z.number().int().min(1).max(100_000), restock: z.boolean() }))
          .min(1, 'Выберите, что возвращают')
          .max(100),
        method: z.enum(['cash', 'card']),
        reason: z.string().trim().min(2, 'Укажите причину возврата').max(200),
      }),
      req.body,
    );
    if (new Set(b.items.map((i) => i.saleItemId)).size !== b.items.length) throw new HttpError(400, 'Позиция указана дважды', 'VALIDATION', 'items');
    const user = req.user!;
    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const s = (
        await client.query<{ id: number; created_at: Date; deleted_at: Date | null; payment_method: string | null; session_id: number | null; visit_id: number | null }>(
          'SELECT id, created_at, deleted_at, payment_method, session_id, visit_id FROM sales WHERE id = $1 FOR UPDATE',
          [id],
        )
      ).rows[0];
      if (!s) throw new HttpError(404, 'Чек не найден');
      if (Date.now() - new Date(s.created_at).getTime() > RETURN_DAYS * 86400_000) throw new HttpError(400, `Чеку больше ${RETURN_DAYS} дней — возврат не оформить`, 'TOO_OLD');
      const blocker = await returnBlocker(client, s);
      if (blocker) throw new HttpError(400, blocker, 'NOT_RETURNABLE');

      const rows = await client.query<{ id: number; product_id: number; product_name: string; qty: number; qty_unit: number; amount: string; unit_cost: number; returned_qty: number; refunded: string }>(
        `SELECT si.id, si.product_id, si.product_name, si.qty, si.qty_unit, si.amount, si.unit_cost, si.returned_qty,
                COALESCE((SELECT SUM(ri.amount) FROM sale_return_items ri WHERE ri.sale_item_id = si.id), 0) AS refunded
         FROM sale_items si WHERE si.sale_id = $1 FOR UPDATE OF si`,
        [id],
      );
      const byId = new Map(rows.rows.map((r) => [r.id, r]));
      let total = 0;
      let cost = 0;
      const lines: Array<{ it: (typeof rows.rows)[number]; qty: number; amount: number; restock: boolean }> = [];
      for (const i of b.items) {
        const it = byId.get(i.saleItemId);
        if (!it) throw new HttpError(400, 'Позиции нет в этом чеке', 'VALIDATION', 'items');
        const left = it.qty - it.returned_qty;
        if (i.qty > left) {
          const w = it.qty_unit === 1000;
          throw new HttpError(400, `«${it.product_name}»: вернуть можно не больше ${qtyText(left, w)}${w ? '' : ' шт'}`, 'VALIDATION', 'items');
        }
        // Последние единицы позиции — ровно остаток суммы, чтобы копейки не терялись при частичных возвратах
        const amount = i.qty === left ? num(it.amount) - num(it.refunded) : Math.round((num(it.amount) * i.qty) / it.qty);
        total += amount;
        if (i.restock) cost += Math.round((it.unit_cost * i.qty) / it.qty_unit);
        lines.push({ it, qty: i.qty, amount, restock: i.restock });
      }

      const pay = total > 0
        ? (
            await client.query<{ id: number }>(
              `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, sale_id, note)
               VALUES ($1, $2, $3, $4, 'sale', 'refund', $5, $6) RETURNING id`,
              [user.id, shift.id, b.method, -total, id, `Возврат по чеку #${id}: ${b.reason}`],
            )
          ).rows[0].id
        : null;
      const r = await client.query<{ id: number }>(
        `INSERT INTO sale_returns (sale_id, shift_id, total, cost, method, reason, payment_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [id, shift.id, total, cost, b.method, b.reason, pay, user.id],
      );
      const returnId = r.rows[0].id;
      for (const l of lines) {
        await client.query('INSERT INTO sale_return_items (return_id, sale_item_id, qty, amount, restocked) VALUES ($1, $2, $3, $4, $5)', [
          returnId, l.it.id, l.qty, l.amount, l.restock,
        ]);
        await client.query('UPDATE sale_items SET returned_qty = returned_qty + $1 WHERE id = $2', [l.qty, l.it.id]);
        if (l.restock) {
          // На полку: товар снова в продаже (с учётом остатка — даже если склад по нему раньше не вели)
          const p = await client.query<{ track_stock: boolean }>('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 RETURNING track_stock', [l.qty, l.it.product_id]);
          if (p.rows[0]?.track_stock) {
            await client.query(
              `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by, sale_id, shift_id)
               VALUES ($1, $2, 'return', 'bar', $3, $4, $5, $6, $7)`,
              [l.it.product_id, l.qty, l.it.unit_cost, `Возврат по чеку #${id}`, user.id, id, shift.id],
            );
          }
        }
      }
      await audit(client, user.id, 'sale.return', 'sale', id, null, {
        returnId,
        total,
        method: b.method,
        items: lines.map((l) => ({ name: l.it.product_name, qty: l.qty, qtyUnit: l.it.qty_unit, amount: l.amount, restock: l.restock })),
      }, b.reason);
      return { id: returnId, total, method: b.method };
    });
    res.status(201).json(out);
  }),
);
