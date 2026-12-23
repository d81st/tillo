import type { MethodLabel } from '../lib/settlement.js';
import { query } from '../../db/pool.js';
import { reverseSaleLoyalty } from '../lib/loyalty.js';
import { queueSaleRefund } from '../lib/fiscal.js';
import { config } from '../../config.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { HttpError } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import { type Db, withTx, num, setReason } from '../lib/db.js';
import { restoreSaleStock } from '../products/index.js';
import { audit } from '../lib/audit.js';
import { assertShiftNotClosed } from '../lib/shift.js';
import { saleHolder, saleLabelSql, saleOrigins } from './sales.holders.js';
import { changed } from '../live/index.js';
import type { AuthUser } from '../../middleware/auth.js';
import { saleKeeper } from './sales.holders.js';

/**
 * Чек убран: товар — на склад (и продукты техкарт), оплата, долг и баллы — назад, в налоговую — отмена. Можно ли это сделать, решает
 * вызывающий: касса (удаление чека) или модуль отрасли (отмена оплаты выезда). Возвращает, сколько денег вернуть клиенту.
 */
export async function annulSale(db: Db, id: number, userId: number, reason: string): Promise<{ cash: number; card: number }> {
  await db.query('UPDATE sales SET deleted_at = now(), deleted_by = $1 WHERE id = $2', [userId, id]);
  changed('sales');
  await restoreSaleStock(db, id, userId);
  await setReason(db, `Чек #${id} удалён${reason ? `: ${reason}` : ''}`);
  const back = await db.query<{ method: string; amount: string }>('UPDATE payments SET voided_at = now() WHERE sale_id = $1 AND voided_at IS NULL RETURNING method, amount', [id]);
  await db.query('UPDATE debts SET voided_at = now() WHERE sale_id = $1 AND voided_at IS NULL', [id]);
  // Баллы по чеку: списанные — клиенту обратно, начисленные — снимаются
  await reverseSaleLoyalty(db, id, userId);
  // Чек не ушёл в кассу — не отправляем; ушёл — пробиваем отмену
  await queueSaleRefund(db, { saleId: id, userId });
  const cash = back.rows.filter((p) => p.method === 'cash').reduce((s, p) => s + num(p.amount), 0);
  return { cash, card: back.rows.reduce((s, p) => s + num(p.amount), 0) - cash };
}

export async function deleteSale(id: number, user: AuthUser, reason: string) {

  await withTx(async (client) => {
    const cur = await client.query<{
      created_at: Date; created_by: number; shift_id: number | null; deleted_at: Date | null;
      ref_type: string | null; payment_method: string | null; total: string; kept_by: string | null;
    }>(
      'SELECT created_at, created_by, shift_id, deleted_at, ref_type, payment_method, total, kept_by FROM sales WHERE id = $1 FOR UPDATE',
      [id],
    );
    const s = cur.rows[0];
    if (!s || s.deleted_at) throw new HttpError(404, 'Продажа не найдена');
    // Деньги такой продажи — в кассе модуля и в её смене (касса ПК-зала); удалять здесь нельзя
    const keeper = saleKeeper(s.kept_by);
    if (keeper) throw new HttpError(400, keeper.deleteError, 'KEPT_SALE');

    if (!can(user, 'session.void')) {
      if (s.created_by !== user.id) throw new HttpError(403, 'Можно удалить только свою продажу');
      const ageMs = Date.now() - new Date(s.created_at).getTime();
      if (ageMs > 5 * 60 * 1000) {
        throw new HttpError(403, 'Удалить продажу старше 5 минут может только администратор');
      }
    }
    await assertShiftNotClosed(client, s.shift_id, 'Продажа уже вошла в сданную смену');
    // Товар в чеке отрасли (стол, визит), уже оплаченном вместе с ним
    const holder = saleHolder(s.ref_type);
    if (holder && s.payment_method !== null) {
      throw new HttpError(400, `Продажа оплачена вместе ${holder.together} — удалить нельзя`);
    }
    // По чеку уже был возврат — деньги и товар ушли отдельной операцией, удалить чек целиком нельзя
    const ret = await client.query('SELECT 1 FROM sale_returns WHERE sale_id = $1 LIMIT 1', [id]);
    if (ret.rowCount) throw new HttpError(400, 'По чеку уже оформлен возврат — удалить его нельзя', 'HAS_RETURNS');
    for (const o of saleOrigins()) {
      const why = await o.blocker?.(client, id);
      if (why) throw new HttpError(400, why, 'KEPT_SALE');
    }
    // Долг по чеку клиент уже вернул — эти деньги с чеком не исчезнут. (Онлайн-оплата удалённого чека видна в «Настройках»: «верните деньги гостю»)
    const back = await client.query<{ repaid: string }>(
      `SELECT COALESCE(SUM(p.amount), 0) AS repaid FROM payments p JOIN debts d ON d.id = p.debt_id
       WHERE d.sale_id = $1 AND d.voided_at IS NULL AND p.voided_at IS NULL`,
      [id],
    );
    const repaid = num(back.rows[0].repaid);
    if (repaid > 0) {
      throw new HttpError(400, `По этому чеку клиент уже вернул ${repaid.toLocaleString('ru-RU')} сум долга. Сначала отмените эту оплату в «Должниках» или оформите возврат товара`, 'DEBT_PAID');
    }

    await annulSale(client, id, user.id, reason);
    for (const o of saleOrigins()) await o.deleted?.(client, id, reason);
    await audit(client, user.id, 'sale.delete', 'sale', id, { total: num(s.total) }, null, reason);
  });
  return ({ ok: true });
}

/** Фильтр списка продаж: без права на отчёты — только сегодняшние */
export interface SalesFilter {
  all: boolean;
  from: string | null;
  to: string | null;
  shiftId: number | null;
  limit: number;
}

/** Чеки с позициями, кто продал, точка и клиент; возвраты по чеку */
export async function listSales(f: SalesFilter) {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const conditions: string[] = ['s.deleted_at IS NULL'];

  if (!f.all) {
    conditions.push(`(s.created_at AT TIME ZONE ${p(config.businessTimezone)})::date = ${p(todayInBusinessTz())}::date`);
  } else {
    const from = f.from;
    const to = f.to;
    if (from) conditions.push(`s.created_at >= ${p(from)}::timestamptz`);
    if (to) conditions.push(`s.created_at < ${p(to)}::timestamptz`);
    if (!from && !to) {
      conditions.push(`(s.created_at AT TIME ZONE ${p(config.businessTimezone)})::date = ${p(todayInBusinessTz())}::date`);
    }
  }
  if (f.shiftId !== null) conditions.push(`s.shift_id = ${p(f.shiftId)}`);
  const limit = f.limit;

  // Позиции агрегируются внутри своего чека (GROUP BY s.id) — s.total не суммируется
  const { rows } = await query(
    `SELECT s.id, s.created_at, s.total, s.payment_method, s.ref_type, s.ref_id, s.note, s.created_by AS created_by_id,
            u.username AS created_by, u.full_name AS created_by_name,
            ${saleLabelSql()} AS ref_label, c.name AS customer_name, sh.status AS shift_status,
            (SELECT COALESCE(SUM(r.total), 0) FROM sale_returns r WHERE r.sale_id = s.id) AS returned,
            COALESCE(
              json_agg(json_build_object('name', si.product_name, 'qty', si.qty, 'amount', si.amount, 'qtyUnit', si.qty_unit)
                       ORDER BY si.id) FILTER (WHERE si.id IS NOT NULL),
              '[]'
            ) AS items
     FROM sales s
     JOIN users u ON u.id = s.created_by
     LEFT JOIN customers c ON c.id = s.customer_id
     LEFT JOIN shifts sh ON sh.id = s.shift_id
     LEFT JOIN sale_items si ON si.sale_id = s.id
     WHERE ${conditions.join(' AND ')}
     GROUP BY s.id, u.username, u.full_name, c.name, sh.status
     ORDER BY s.created_at DESC
     LIMIT ${p(limit)}`,
    params,
  );
  return (
    rows.map((r) => ({
      id: r.id as number,
      createdAt: r.created_at as Date,
      total: num(r.total),
      paymentMethod: r.payment_method as MethodLabel | null,
      // Чек отрасли, куда положен товар (стол клуба, визит салона), и его имя
      ref: r.ref_type ? { type: r.ref_type as string, id: r.ref_id as number } : null,
      refLabel: (r.ref_label as string | null) ?? null,
      customerName: r.customer_name as string | null,
      note: r.note as string,
      createdBy: (r.created_by_name || r.created_by) as string,
      createdById: r.created_by_id as number,
      editable: r.shift_status === 'open' && (!saleHolder(r.ref_type) || r.payment_method === null) && num(r.returned) === 0,
      // Сколько вернули покупателю по этому чеку
      returned: num(r.returned),
      // qtyUnit 1000 — товар на вес, qty в граммах
      items: r.items as Array<{ name: string; qty: number; amount: number; qtyUnit: number }>,
    }))
  );
}
