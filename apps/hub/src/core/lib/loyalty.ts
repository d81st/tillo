import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { num, type Db } from './db.js';
import { groupShare } from './groups.js';

/**
 * Программа лояльности: 1 балл = 1 сум.
 * Начисление — процент от денег, которые клиент заплатил (наличные и карта, без долга и без самих баллов).
 * Списание — часть счёта баллами: в счёте это скидка «Баллы», выручка уменьшается, касса сходится.
 * Баллы общие для клиента внутри бизнеса: игровой клуб, кафе, салон — одна копилка.
 * В группе бизнесов с общими баллами копилка — у группы, по телефону клиента (правила — тоже у группы);
 * клиент без телефона копит в своём бизнесе.
 */

/** Что присылает касса при оплате: чей счёт и сколько баллов списать */
export const loyaltyInputSchema = z.object({
  customerId: z.number().int().positive(),
  redeem: z.number().int().min(0).max(100_000_000).optional().default(0),
});
export interface LoyaltyConfig {
  on: boolean;
  earnPct: number;
  maxRedeemPct: number;
  /** Баллы общие в группе бизнесов — её название */
  group: string | null;
}

export async function loyaltyConfig(db: Db): Promise<LoyaltyConfig> {
  const g = await groupShare(db, 'loyalty');
  const { rows } = g
    ? await db.query<{ loyalty_on: boolean; earn_pct: string; max_redeem_pct: number; name: string }>('SELECT loyalty_on, earn_pct, max_redeem_pct, name FROM business_groups WHERE id = $1', [g])
    : await db.query<{ loyalty_on: boolean; earn_pct: string; max_redeem_pct: number; name: string }>(
        'SELECT loyalty_on, earn_pct, max_redeem_pct, NULL AS name FROM foundation_config WHERE business_id = app_business_id()',
      );
  const r = rows[0];
  return { on: !!r?.loyalty_on, earnPct: Number(r?.earn_pct ?? 0), maxRedeemPct: r?.max_redeem_pct ?? 50, group: g ? (r?.name ?? '') : null };
}

/** Чья копилка: группы (по телефону) или своего бизнеса */
type Account = { group: number; phone: string } | { group: null };

async function accountOf(db: Db, customerId: number): Promise<Account> {
  const g = await groupShare(db, 'loyalty');
  if (!g) return { group: null };
  const { rows } = await db.query<{ phone: string }>('SELECT phone FROM customers WHERE id = $1', [customerId]);
  return rows[0]?.phone ? { group: g, phone: rows[0].phone } : { group: null };
}

export async function loyaltyBalance(db: Db, customerId: number, lock = false): Promise<number> {
  const acc = await accountOf(db, customerId);
  const { rows } = acc.group
    ? await db.query<{ points: string }>(`SELECT points FROM loyalty_group_accounts WHERE group_id = $1 AND phone = $2 ${lock ? 'FOR UPDATE' : ''}`, [acc.group, acc.phone])
    : await db.query<{ points: string }>(`SELECT points FROM loyalty_accounts WHERE business_id = app_business_id() AND customer_id = $1 ${lock ? 'FOR UPDATE' : ''}`, [customerId]);
  return num(rows[0]?.points ?? 0);
}

/** Сколько баллов можно списать на счёт: не больше баланса и не больше доли счёта */
export function redeemLimit(cfg: LoyaltyConfig, balance: number, base: number): number {
  if (!cfg.on || base <= 0) return 0;
  return Math.max(0, Math.min(balance, Math.floor((base * cfg.maxRedeemPct) / 100)));
}

export interface LoyaltyRef {
  sessionId?: number | null;
  saleId?: number | null;
  visitId?: number | null;
}

async function move(db: Db, customerId: number, delta: number, kind: 'earn' | 'redeem' | 'adjust', reason: string, ref: LoyaltyRef, userId: number | null): Promise<number> {
  const acc = await accountOf(db, customerId);
  if (acc.group) {
    if (delta >= 0) {
      await db.query(
        `INSERT INTO loyalty_group_accounts (group_id, phone, points) VALUES ($1, $2, $3)
         ON CONFLICT (group_id, phone) DO UPDATE SET points = loyalty_group_accounts.points + EXCLUDED.points`,
        [acc.group, acc.phone, delta],
      );
    } else {
      const r = await db.query('UPDATE loyalty_group_accounts SET points = points + $3 WHERE group_id = $1 AND phone = $2', [acc.group, acc.phone, delta]);
      if (!r.rowCount) throw new HttpError(400, 'У клиента нет баллов', 'VALIDATION', 'loyalty');
    }
  } else if (delta >= 0) {
    await db.query(
      `INSERT INTO loyalty_accounts (customer_id, points) VALUES ($1, $2)
       ON CONFLICT (business_id, customer_id) DO UPDATE SET points = loyalty_accounts.points + EXCLUDED.points`,
      [customerId, delta],
    );
  } else {
    // Списание — только с существующего счёта (баланс проверен под замком); вставка с минусом нарушила бы проверку
    const r = await db.query('UPDATE loyalty_accounts SET points = points + $2 WHERE business_id = app_business_id() AND customer_id = $1', [customerId, delta]);
    if (!r.rowCount) throw new HttpError(400, 'У клиента нет баллов', 'VALIDATION', 'loyalty');
  }
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO loyalty_entries (customer_id, delta, reason, kind, session_id, sale_id, visit_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [customerId, delta, reason.slice(0, 200), kind, ref.sessionId ?? null, ref.saleId ?? null, ref.visitId ?? null, userId],
  );
  return rows[0].id;
}

/** Привязать запись к чеку, который появился позже списания (кафе: чек создаётся после расчёта суммы) */
export async function linkLoyaltyEntry(db: Db, entryId: number, ref: LoyaltyRef) {
  await db.query('UPDATE loyalty_entries SET session_id = COALESCE($2, session_id), sale_id = COALESCE($3, sale_id), visit_id = COALESCE($4, visit_id) WHERE id = $1', [
    entryId,
    ref.sessionId ?? null,
    ref.saleId ?? null,
    ref.visitId ?? null,
  ]);
}

/**
 * Списать баллы на счёт (в той же транзакции, что и оплата). Возвращает, сколько списано — это скидка.
 * base — сумма счёта, на которую можно списать (после обычной скидки).
 */
export async function redeemPoints(db: Db, a: { customerId: number; points: number; base: number; reason: string; ref: LoyaltyRef; userId: number }): Promise<{ points: number; entryId: number | null }> {
  if (a.points <= 0) return { points: 0, entryId: null };
  const cfg = await loyaltyConfig(db);
  if (!cfg.on) throw new HttpError(400, 'Программа лояльности выключена', 'LOYALTY_OFF', 'loyalty');
  const balance = await loyaltyBalance(db, a.customerId, true);
  const limit = redeemLimit(cfg, balance, a.base);
  if (a.points > limit) {
    throw new HttpError(
      400,
      balance < a.points ? `У клиента ${balance.toLocaleString('ru-RU')} баллов` : `Баллами можно оплатить не больше ${cfg.maxRedeemPct}% счёта — ${limit.toLocaleString('ru-RU')}`,
      'VALIDATION',
      'loyalty',
    );
  }
  const entryId = await move(db, a.customerId, -a.points, 'redeem', a.reason, a.ref, a.userId);
  return { points: a.points, entryId };
}

/** Начислить баллы за оплату деньгами (если программа включена). Возвращает, сколько начислено */
export async function earnPoints(db: Db, a: { customerId: number | null | undefined; paid: number; reason: string; ref: LoyaltyRef; userId: number }): Promise<number> {
  if (!a.customerId || a.paid <= 0) return 0;
  const cfg = await loyaltyConfig(db);
  if (!cfg.on || cfg.earnPct <= 0) return 0;
  const points = Math.floor((a.paid * cfg.earnPct) / 100);
  if (points <= 0) return 0;
  await move(db, a.customerId, points, 'earn', a.reason, a.ref, a.userId);
  return points;
}

/** Ручная поправка (подарок, ошибка кассира): баланс не уходит в минус */
export async function adjustPoints(db: Db, a: { customerId: number; delta: number; reason: string; userId: number }) {
  const balance = await loyaltyBalance(db, a.customerId, true);
  if (balance + a.delta < 0) throw new HttpError(400, `Списать больше баланса (${balance.toLocaleString('ru-RU')}) нельзя`, 'VALIDATION', 'delta');
  await move(db, a.customerId, a.delta, 'adjust', a.reason, {}, a.userId);
  return balance + a.delta;
}

/** Оплату визита или стола отменили: всё, что за него начислено и списано, — обратно. Оплатят и отменят снова — считается только остаток */
export async function undoLoyalty(db: Db, ref: { visitId: number } | { sessionId: number }, userId: number): Promise<void> {
  const [column, id, what] = 'visitId' in ref ? ['visit_id', ref.visitId, 'визита'] : ['session_id', ref.sessionId, 'сессии'];
  const { rows } = await db.query<{ customer_id: number; delta: string }>(`SELECT customer_id, SUM(delta)::bigint AS delta FROM loyalty_entries WHERE ${column} = $1 GROUP BY customer_id`, [id]);
  for (const r of rows) {
    const back = -num(r.delta);
    const delta = back < 0 ? -Math.min(-back, await loyaltyBalance(db, r.customer_id, true)) : back;
    if (delta) await move(db, r.customer_id, delta, 'adjust', `Оплата ${what} #${id} отменена`, ref, userId);
  }
}

/**
 * Чек удалили — баллы по нему откатываются: списанные возвращаются клиенту, начисленные снимаются.
 * Если клиент начисленное уже потратил, снимаем сколько есть — баланс не уходит в минус.
 */
export async function reverseSaleLoyalty(db: Db, saleId: number, userId: number, share = 1): Promise<void> {
  const { rows } = await db.query<{ customer_id: number; kind: string; delta: string }>(
    `SELECT customer_id, kind, SUM(delta)::bigint AS delta FROM loyalty_entries WHERE sale_id = $1 AND kind IN ('earn', 'redeem') GROUP BY customer_id, kind`,
    [saleId],
  );
  for (const r of rows) {
    const back = Math.round(-num(r.delta) * share);
    if (back === 0) continue;
    if (back > 0) {
      await move(db, r.customer_id, back, 'adjust', `Возврат баллов: отмена по чеку #${saleId}`, { saleId }, userId);
    } else {
      const balance = await loyaltyBalance(db, r.customer_id, true);
      const take = Math.min(balance, -back);
      if (take > 0) await move(db, r.customer_id, -take, 'adjust', `Снятие баллов: отмена по чеку #${saleId}`, { saleId }, userId);
    }
  }
}
