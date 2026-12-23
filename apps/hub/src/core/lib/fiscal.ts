import type { Db } from './db.js';
import { num } from './db.js';

/**
 * Очередь фискальных чеков. Чек ставится в очередь в той же транзакции, что и оплата: оплата прошла —
 * чек точно будет; касса не ответила — оплата всё равно проведена, чек уйдёт повтором (это делает модуль payments).
 * Пока виртуальная касса не подключена, сюда ничего не пишется.
 */

export interface FiscalLine {
  name: string;
  /** ИКПУ — код товара или услуги в классификаторе налоговой */
  ikpu: string;
  qty: number;
  price: number;
  amount: number;
}

type FiscalSource = 'session' | 'sale' | 'visit' | 'stay' | 'membership' | 'tournament' | 'tuition' | 'return' | 'debt';

interface FiscalSettings {
  serviceIkpu: string;
  goodsIkpu: string;
}

async function activeFiscal(db: Db): Promise<{ provider: string; settings: FiscalSettings } | null> {
  const { rows } = await db.query<{ provider: string; settings: Record<string, string> }>(
    `SELECT provider, settings FROM integrations WHERE business_id = app_business_id() AND kind = 'fiscal' AND is_active`,
  );
  const r = rows[0];
  if (!r) return null;
  return { provider: r.provider, settings: { serviceIkpu: r.settings.serviceIkpu ?? '', goodsIkpu: r.settings.goodsIkpu ?? '' } };
}

const TITLES: Record<FiscalSource, string> = {
  session: 'Игровое время',
  sale: 'Покупка',
  visit: 'Услуги',
  stay: 'Проживание',
  membership: 'Абонемент',
  tournament: 'Взнос за турнир',
  tuition: 'Обучение',
  return: 'Возврат',
  debt: 'Погашение долга',
};

/** Строки чека продажи: товары с их ИКПУ (у товара пусто — ИКПУ товаров из настроек кассы) */
async function saleLines(db: Db, saleId: number, goodsIkpu: string): Promise<FiscalLine[]> {
  const { rows } = await db.query<{ product_name: string; ikpu: string | null; qty: string; qty_unit: number; amount: string }>(
    `SELECT si.product_name, p.ikpu, si.qty, si.qty_unit, si.amount
     FROM sale_items si LEFT JOIN products p ON p.id = si.product_id
     WHERE si.sale_id = $1 ORDER BY si.id`,
    [saleId],
  );
  return rows.map((r) => {
    const qty = num(r.qty) / (r.qty_unit || 1);
    const amount = num(r.amount);
    return { name: r.product_name, ikpu: r.ikpu || goodsIkpu, qty, price: qty > 0 ? Math.round(amount / qty) : amount, amount };
  });
}

/**
 * Чек на деньги, принятые при расчёте (settle). Долговая часть в чек не входит — она пробивается при погашении.
 * Строки — товары, если оплачен весь чек продажи; иначе одна строка услуги на оплаченную сумму.
 */
export async function queueSettlementReceipt(
  db: Db,
  a: { source: string; parts: Array<{ method: string; amount: number }>; saleId?: number | null; ref?: { type: string; id: number } | null; userId: number; title?: string },
): Promise<number | null> {
  const total = a.parts.reduce((s, p) => s + p.amount, 0);
  if (total <= 0) return null;
  const cfg = await activeFiscal(db);
  if (!cfg) return null;
  const cash = a.parts.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
  const title = a.title ?? TITLES[a.source as FiscalSource] ?? 'Оплата';
  let lines: FiscalLine[] = [];
  if (a.source === 'sale' && a.saleId) {
    lines = await saleLines(db, a.saleId, cfg.settings.goodsIkpu);
    const goods = lines.reduce((s, l) => s + l.amount, 0);
    // Чек кафе больше суммы блюд на обслуживание: оно — своей строкой, а не «Покупка» вместо всех блюд
    const { rows } = await db.query<{ total: string }>('SELECT total FROM sales WHERE id = $1', [a.saleId]);
    if (total === num(rows[0]?.total) && total > goods) lines.push({ name: 'Обслуживание', ikpu: cfg.settings.serviceIkpu, qty: 1, price: total - goods, amount: total - goods });
    else if (goods !== total) lines = [];
  }
  if (lines.length === 0) lines = [{ name: title, ikpu: cfg.settings.serviceIkpu, qty: 1, price: total, amount: total }];
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO fiscal_receipts (kind, provider, source, title, sale_id, ref_type, ref_id, total, cash, cashless, lines, created_by)
     VALUES ('sale', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [cfg.provider, a.source, title.slice(0, 120), a.saleId ?? null, a.ref?.type ?? null, a.ref?.id ?? null, total, cash, total - cash, JSON.stringify(lines), a.userId],
  );
  notifyQueued();
  return rows[0].id;
}

/**
 * Чек продажи отменили или вернули часть товара.
 * Чек ещё не ушёл в кассу и удалена вся продажа — просто не отправляем его. Ушёл — пробиваем возврат.
 */
export async function queueSaleRefund(
  db: Db,
  a: { saleId: number; returnId?: number | null; lines?: FiscalLine[] | null; method?: 'cash' | 'card'; userId: number },
): Promise<void> {
  const { rows } = await db.query<{ id: number; status: string; provider: string; cash: string; cashless: string; lines: FiscalLine[] }>(
    `SELECT id, status, provider, cash, cashless, lines FROM fiscal_receipts WHERE sale_id = $1 AND kind = 'sale' AND status <> 'cancelled' ORDER BY id`,
    [a.saleId],
  );
  for (const r of rows) {
    if (!a.lines && (r.status === 'pending' || r.status === 'failed')) {
      await db.query(`UPDATE fiscal_receipts SET status = 'cancelled', error = 'Чек продажи удалён до отправки' WHERE id = $1`, [r.id]);
      continue;
    }
    // ИКПУ возвращённых позиций — как в исходном чеке; он был пробит одной строкой — её код
    const lines = (a.lines ?? r.lines).map((l) => ({ ...l, ikpu: l.ikpu || r.lines.find((x) => x.name === l.name)?.ikpu || r.lines[0]?.ikpu || '' }));
    const total = lines.reduce((s, l) => s + l.amount, 0);
    if (total <= 0) continue;
    // Отмена всего чека — теми же способами, что и оплата; частичный возврат — способом возврата
    const cash = a.lines ? (a.method === 'cash' ? total : 0) : num(r.cash);
    await db.query(
      `INSERT INTO fiscal_receipts (kind, provider, source, title, sale_id, return_id, refund_of, total, cash, cashless, lines, created_by)
       VALUES ('refund', $1, 'return', $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [r.provider, a.returnId ? `Возврат по чеку #${a.saleId}` : `Отмена чека #${a.saleId}`, a.saleId, a.returnId ?? null, r.id, total, cash, total - cash, JSON.stringify(lines), a.userId],
    );
    notifyQueued();
    // Частичный возврат пробиваем один раз — по первому чеку продажи
    if (a.lines) break;
  }
}

/**
 * Деньги за услугу вернули (отмена сессии, абонемента, взноса, переплата): возвратный чек к тем, что были пробиты за неё.
 * Больше пробитого не возвращаем. Чек ещё не ушёл и возвращают его целиком — просто не отправляем.
 */
export async function queueRefund(
  db: Db,
  a: { ref?: { type: string; id: number } | null; saleId?: number | null; amount: number; method: string; userId: number; title: string },
): Promise<void> {
  if (a.amount <= 0 || (!a.ref && !a.saleId)) return;
  const { rows } = await db.query<{ id: number; status: string; provider: string; total: string; left_total: string; lines: FiscalLine[] }>(
    `SELECT r.id, r.status, r.provider, r.total, r.lines,
            r.total - COALESCE((SELECT SUM(x.total) FROM fiscal_receipts x WHERE x.refund_of = r.id AND x.status <> 'cancelled'), 0) AS left_total
     FROM fiscal_receipts r
     WHERE r.kind = 'sale' AND r.source <> 'debt' AND r.status <> 'cancelled'
       AND ((r.ref_type = $1 AND r.ref_id = $2) OR r.sale_id = $3)
     ORDER BY r.id DESC FOR UPDATE OF r`,
    [a.ref?.type ?? null, a.ref?.id ?? null, a.saleId ?? null],
  );
  let left = a.amount;
  for (const r of rows) {
    const part = Math.min(left, num(r.left_total));
    if (part <= 0) continue;
    left -= part;
    if (part === num(r.total) && (r.status === 'pending' || r.status === 'failed')) {
      await db.query(`UPDATE fiscal_receipts SET status = 'cancelled', error = 'Деньги вернули до отправки чека' WHERE id = $1`, [r.id]);
      continue;
    }
    const cash = a.method === 'cash' ? part : 0;
    await db.query(
      `INSERT INTO fiscal_receipts (kind, provider, source, title, ref_type, ref_id, sale_id, refund_of, total, cash, cashless, lines, created_by)
       VALUES ('refund', $1, 'return', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [r.provider, a.title.slice(0, 120), a.ref?.type ?? null, a.ref?.id ?? null, a.saleId ?? null, r.id, part, cash, part - cash,
        JSON.stringify([{ name: a.title.slice(0, 120), ikpu: r.lines[0]?.ikpu ?? '', qty: 1, price: part, amount: part }]), a.userId],
    );
    notifyQueued();
    if (left <= 0) break;
  }
}

/**
 * Чек на погашение долга: одна строка услуги на принятую сумму. paymentIds — платежи этого погашения
 * (по одному на каждый закрытый долг): по ним отмена платежа находит чек.
 */
export async function queueDebtPaymentReceipt(
  db: Db,
  a: { paymentIds: number[]; method: 'cash' | 'card'; amount: number; userId: number },
): Promise<number | null> {
  if (a.amount <= 0 || !a.paymentIds.length) return null;
  const cfg = await activeFiscal(db);
  if (!cfg) return null;
  const cash = a.method === 'cash' ? a.amount : 0;
  const lines: FiscalLine[] = [{ name: TITLES.debt, ikpu: cfg.settings.serviceIkpu, qty: 1, price: a.amount, amount: a.amount }];
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO fiscal_receipts (kind, provider, source, title, total, cash, cashless, lines, payment_ids, created_by)
     VALUES ('sale', $1, 'debt', $2, $3, $4, $5, $6, $7::int[], $8) RETURNING id`,
    [cfg.provider, TITLES.debt, a.amount, cash, a.amount - cash, JSON.stringify(lines), a.paymentIds, a.userId],
  );
  notifyQueued();
  return rows[0].id;
}

/**
 * Платёж погашения отменили. Чек ещё не ушёл в кассу — уменьшаем его на этот платёж (или снимаем совсем).
 * Ушёл — пробиваем возврат на сумму платежа тем же способом.
 */
export async function queueDebtPaymentVoid(db: Db, a: { paymentId: number; amount: number; method: string; userId: number }): Promise<void> {
  const { rows } = await db.query<{ id: number; status: string; provider: string; total: string; cash: string; cashless: string; lines: FiscalLine[] }>(
    `SELECT id, status, provider, total, cash, cashless, lines FROM fiscal_receipts
     WHERE source = 'debt' AND kind = 'sale' AND status <> 'cancelled' AND payment_ids @> ARRAY[$1]::int[] ORDER BY id LIMIT 1 FOR UPDATE`,
    [a.paymentId],
  );
  const r = rows[0];
  if (!r) return;
  const ikpu = r.lines[0]?.ikpu ?? '';
  const isCash = a.method === 'cash';
  if (r.status === 'pending' || r.status === 'failed') {
    const total = num(r.total) - a.amount;
    if (total <= 0) {
      await db.query(`UPDATE fiscal_receipts SET status = 'cancelled', error = 'Погашение отменено до отправки чека' WHERE id = $1`, [r.id]);
      return;
    }
    await db.query(
      `UPDATE fiscal_receipts SET total = $2, cash = GREATEST(cash - $3, 0), cashless = GREATEST(cashless - $4, 0), lines = $5,
              payment_ids = array_remove(payment_ids, $6) WHERE id = $1`,
      [r.id, total, isCash ? a.amount : 0, isCash ? 0 : a.amount, JSON.stringify([{ name: TITLES.debt, ikpu, qty: 1, price: total, amount: total }]), a.paymentId],
    );
    return;
  }
  const lines: FiscalLine[] = [{ name: TITLES.debt, ikpu, qty: 1, price: a.amount, amount: a.amount }];
  await db.query(
    `INSERT INTO fiscal_receipts (kind, provider, source, title, refund_of, total, cash, cashless, lines, payment_ids, created_by)
     VALUES ('refund', $1, 'return', 'Отмена погашения долга', $2, $3, $4, $5, $6, ARRAY[$7]::int[], $8)`,
    [r.provider, r.id, a.amount, isCash ? a.amount : 0, isCash ? 0 : a.amount, JSON.stringify(lines), a.paymentId, a.userId],
  );
  notifyQueued();
}

let onQueued: (() => void) | null = null;
/** Модуль кассы подписывается, чтобы отправить чек сразу после записи, не дожидаясь обхода очереди */
export function onFiscalQueued(fn: (() => void) | null) {
  onQueued = fn;
}
function notifyQueued() {
  onQueued?.();
}
