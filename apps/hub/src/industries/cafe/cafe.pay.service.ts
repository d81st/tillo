import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { assertPerm } from '../../middleware/auth.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { requireOpenShift } from '../../core/lib/shift.js';
import { settle } from '../../core/lib/settlement.js';
import { getSettings } from '../../core/lib/settings.js';
import { discountFromPercent } from '@modules/club/sessions/index.js';
import { assertSellable, loadForSale, takeStock } from '../../core/products/index.js';
import { lockOrder, one } from './cafe.orders.model.js';
import { serviceFor, servicePct } from './cafe.settings.service.js';
import { earnPoints, linkLoyaltyEntry, redeemPoints } from '../../core/lib/loyalty.js';
import { payOrderSchema } from './cafe.pay.schema.js';
import type { AuthUser } from '../../middleware/auth.js';
import { changed } from '../../core/live/index.js';

export async function payOrder(id: number, b: z.infer<typeof payOrderSchema>, user: AuthUser) {
  const out = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const order = await lockOrder(client, id);
    const items = await client.query<{ id: number; product_id: number; name: string; price: number; qty: number; status: string }>(
      `SELECT id, product_id, name, price, qty, status FROM cafe_order_items WHERE order_id = $1 AND status <> 'cancelled' ORDER BY id`,
      [id],
    );
    if (!items.rows.length) throw new HttpError(400, 'В заказе нет позиций — отмените его', 'EMPTY');
    const notSent = items.rows.filter((i) => i.status === 'new');
    if (notSent.length) throw new HttpError(409, `Не отправлено на кухню: ${notSent.map((i) => i.name).join(', ')}. Отправьте или уберите`, 'NOT_SENT');
    const gross = items.rows.reduce((s, i) => s + i.price * i.qty, 0);
    // Скидка: с правом, в пределах лимита сотрудника и с причиной
    let discount = 0;
    if (b.discount && (b.discount.amount || b.discount.percent)) {
      assertPerm(user, 'discount.apply', 'Нет права на скидку');
      discount = b.discount.percent ? discountFromPercent(gross, b.discount.percent) : Math.min(gross, b.discount.amount ?? 0);
      // Точно, без округления: при лимите 10% скидка 10,4% уже не проходит
      if (discount * 100 > gross * user.discountLimitPct) {
        throw new HttpError(403, `Скидка больше вашего лимита (${user.discountLimitPct}%)`, 'DISCOUNT_LIMIT', 'discount');
      }
      if (b.discount.reason.length < 2) throw new HttpError(400, 'Укажите причину скидки', 'VALIDATION', 'reason');
    }
    // Баллы гостя — как скидка «Баллы»: распределяется по блюдам вместе с обычной скидкой
    let pointsUsed = 0;
    let redeemEntry: number | null = null;
    if (b.loyalty?.redeem) {
      const red = await redeemPoints(client, { customerId: b.loyalty.customerId, points: b.loyalty.redeem, base: gross - discount, reason: `Кафе, заказ #${id}`, ref: {}, userId: user.id });
      pointsUsed = red.points;
      redeemEntry = red.entryId;
      discount += pointsUsed;
    }
    // Обслуживание — процент заведения к счёту за столом (с собой — без него), от суммы после скидки
    const pct = order.table_id ? await servicePct(client) : 0;
    const service = serviceFor(gross - discount, pct);
    const due = gross - discount + service;
    const settings = await getSettings(client);
    // Склад: продают только то, что есть; блюдо по техкарте списывает продукты
    const byId = await loadForSale(client, items.rows.map((i) => i.product_id));
    const need = new Map<number, number>();
    for (const i of items.rows) need.set(i.product_id, (need.get(i.product_id) ?? 0) + i.qty);
    for (const [pid, qty] of need) assertSellable(byId.get(pid), qty, { where: settings.separateWarehouse ? 'на баре' : 'в наличии', atPayment: true });
    const sale = await client.query<{ id: number }>(
      `INSERT INTO sales (created_by, payment_method, total, note, shift_id, order_id) VALUES ($1, NULL, $2, $3, $4, $5) RETURNING id`,
      [user.id, due, [discount - pointsUsed ? `Скидка ${discount - pointsUsed}: ${b.discount?.reason ?? ''}` : '', pointsUsed ? `Баллы ${pointsUsed}` : '', service ? `Обслуживание ${pct}%: ${service}` : ''].filter(Boolean).join('; '), shift.id, id],
    );
    const saleId = sale.rows[0].id;
    // Скидка распределяется по позициям пропорционально — отчёты по блюдам видят реальную выручку
    let left = discount;
    for (const [k, i] of items.rows.entries()) {
      const amount = i.price * i.qty;
      const cut = k === items.rows.length - 1 ? left : Math.floor((discount * amount) / Math.max(1, gross));
      left -= cut;
      const p = byId.get(i.product_id)!;
      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [saleId, i.product_id, i.name, i.price, i.qty, amount - cut, p.unitCost],
      );
      await takeStock(client, saleId, user.id, p, i.qty);
    }
    // «Остальное — наличными / картой»: дополняет части оплаты до суммы к оплате
    let settlement = b.settlement;
    if (b.payRest && due > 0) {
      const parts = settlement.payments.reduce((s, p) => s + p.amount, 0);
      if (due - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: b.payRest, amount: due - parts }] };
    }
    const r = await settle(client, { due, settlement, source: 'sale', saleId, user, shiftId: shift.id, debtReason: 'Кафе' });
    await client.query('UPDATE sales SET payment_method = $1, customer_id = $2 WHERE id = $3', [r.label, r.customerId ?? b.loyalty?.customerId ?? null, saleId]);
    changed('sales');
    const pointsEarned = await earnPoints(client, { customerId: b.loyalty?.customerId, paid: r.paid, reason: `Кафе, заказ #${id}`, ref: { saleId }, userId: user.id });
    if (redeemEntry) await linkLoyaltyEntry(client, redeemEntry, { saleId });
    // Чаевые — отдельный платёж к тому же чеку: официант заказа виден через заказ
    const tip = b.tip?.amount ?? 0;
    if (tip > 0) {
      await client.query(
        `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, sale_id, note) VALUES ($1, $2, $3, $4, 'tip', 'payment', $5, 'Чаевые')`,
        [user.id, shift.id, b.tip!.method, tip, saleId],
      );
    }
    await client.query(
      `UPDATE cafe_order_items SET status = 'served', served_at = COALESCE(served_at, now()) WHERE order_id = $1 AND status IN ('sent', 'cooking', 'ready')`,
      [id],
    );
    await client.query(
      `UPDATE cafe_orders SET status = 'paid', closed_at = now(), closed_by = $1, total = $2, sale_id = $3, discount_amount = $5, service_amount = $6, tip_amount = $7 WHERE id = $4`,
      [user.id, due, saleId, id, discount, service, b.tip?.amount ?? 0],
    );
    if (discount) await audit(client, user.id, 'cafe.discount', 'cafe_order', id, null, { gross, discount }, b.discount?.reason ?? '');
    return { saleId, due, discount, service, pointsUsed, pointsEarned, tip: b.tip?.amount ?? 0, paymentMethod: r.label, debtAmount: r.debtAmount };
  });
  return ({ ...(await one(pool, id)), ...out });
}
