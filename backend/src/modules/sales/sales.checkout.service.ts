import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { assertPerm, can } from '../../middleware/auth.js';
import { withTx } from '../../core/db.js';
import { requireOpenShift } from '../../core/shift.js';
import { settle } from '../../core/settlement.js';
import { earnPoints, linkLoyaltyEntry, redeemPoints } from '../../core/loyalty.js';
import { getSettings } from '../../core/settings.js';
import { assertSellable, lineAmount, loadForSale, takeStock, type SaleProduct } from '../products/index.js';
import { createSchema } from './sales.checkout.schema.js';
import type { AuthUser } from '../../middleware/auth.js';

export async function checkout(b: z.infer<typeof createSchema>, user: AuthUser) {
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

    // Цены и себестоимость — из базы (работник не может подменить цену); строки блокируются для склада.
    // У блюда по техкарте себестоимость — из продуктов, списываются тоже продукты
    const qtyById = new Map<number, number>();
    for (const it of b.items) qtyById.set(it.productId, (qtyById.get(it.productId) ?? 0) + it.qty);
    const byId = await loadForSale(client, [...qtyById.keys()]);

    let total = 0;
    const lines: Array<{ p: SaleProduct; qty: number; amount: number }> = [];
    for (const [pid, qty] of qtyById) {
      const p = byId.get(pid);
      // Продают только то, что есть на баре: в минус не уходим никогда
      assertSellable(p, qty, settings.separateWarehouse ? { where: 'на баре', emptyHint: ' — выдайте со склада' } : {});
      if (!p.byWeight && qty > 99) throw new HttpError(400, `«${p.name}»: не больше 99 шт за раз`, 'VALIDATION', 'items');
      const amount = lineAmount(p.price, qty, p.byWeight);
      total += amount;
      lines.push({ p, qty, amount });
    }

    // Бонусы покупателя — только при оплате сразу; списание — скидка «Баллы», распределённая по позициям
    const payNow = !b.sessionId && !b.visitId;
    if (b.loyalty && !payNow) throw new HttpError(400, 'Бонусы — при оплате, а не при записи на точку или визит', 'VALIDATION', 'loyalty');
    const gross = total;
    let pointsUsed = 0;
    let redeemEntry: number | null = null;
    if (payNow && b.loyalty?.redeem) {
      const red = await redeemPoints(client, { customerId: b.loyalty.customerId, points: b.loyalty.redeem, base: gross, reason: 'Покупка', ref: {}, userId: user.id });
      pointsUsed = red.points;
      redeemEntry = red.entryId;
      total = gross - pointsUsed;
    }

    const sale = await client.query<{ id: number; created_at: Date }>(
      `INSERT INTO sales (created_by, session_id, payment_method, total, note, shift_id, visit_id)
       VALUES ($1, $2, NULL, $3, $4, $5, $6) RETURNING id, created_at`,
      [user.id, b.sessionId ?? null, total, [b.note, pointsUsed ? `Баллы ${pointsUsed}` : ''].filter(Boolean).join('; '), shift.id, b.visitId ?? null],
    );
    const saleId = sale.rows[0].id;
    if (redeemEntry) await linkLoyaltyEntry(client, redeemEntry, { saleId });

    let left = pointsUsed;
    for (const [k, l] of lines.entries()) {
      // Доля баллов в позиции — отчёты по товарам видят реальную выручку
      const cut = k === lines.length - 1 ? left : Math.floor((pointsUsed * l.amount) / Math.max(1, gross));
      left -= cut;
      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost, qty_unit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [saleId, l.p.id, l.p.name, l.p.price, l.qty, l.amount - cut, l.p.unitCost, l.p.byWeight ? 1000 : 1],
      );
      await takeStock(client, saleId, user.id, l.p, l.qty);
    }

    let paymentMethod: string | null = null;
    let debtAmount = 0;
    let pointsEarned = 0;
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
        r.customerId ?? b.loyalty?.customerId ?? null,
        saleId,
      ]);
      pointsEarned = await earnPoints(client, { customerId: b.loyalty?.customerId, paid: r.paid, reason: 'Покупка', ref: { saleId }, userId: user.id });
    }
    return { id: saleId, total, createdAt: sale.rows[0].created_at, paymentMethod, debtAmount, pointsUsed, pointsEarned };
  });

  return ({ id: out.id, total: out.total, createdAt: out.createdAt, paymentMethod: out.paymentMethod, debtAmount: out.debtAmount, pointsUsed: out.pointsUsed, pointsEarned: out.pointsEarned });
}
