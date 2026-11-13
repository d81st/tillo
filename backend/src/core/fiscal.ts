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

export type FiscalSource = 'session' | 'sale' | 'visit' | 'stay' | 'membership' | 'tournament' | 'return';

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
  return: 'Возврат',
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
  a: { source: Exclude<FiscalSource, 'return'>; parts: Array<{ method: string; amount: number }>; saleId?: number | null; sessionId?: number | null; visitId?: number | null; userId: number; title?: string },
): Promise<number | null> {
  const total = a.parts.reduce((s, p) => s + p.amount, 0);
  if (total <= 0) return null;
  const cfg = await activeFiscal(db);
  if (!cfg) return null;
  const cash = a.parts.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
  const title = a.title ?? TITLES[a.source];
  let lines: FiscalLine[] = [];
  if (a.source === 'sale' && a.saleId) {
    lines = await saleLines(db, a.saleId, cfg.settings.goodsIkpu);
    if (lines.reduce((s, l) => s + l.amount, 0) !== total) lines = [];
  }
  if (lines.length === 0) lines = [{ name: title, ikpu: cfg.settings.serviceIkpu, qty: 1, price: total, amount: total }];
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO fiscal_receipts (kind, provider, source, title, sale_id, session_id, visit_id, total, cash, cashless, lines, created_by)
     VALUES ('sale', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [cfg.provider, a.source, title.slice(0, 120), a.saleId ?? null, a.sessionId ?? null, a.visitId ?? null, total, cash, total - cash, JSON.stringify(lines), a.userId],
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
    // ИКПУ возвращённых позиций — как в исходном чеке
    const lines = (a.lines ?? r.lines).map((l) => ({ ...l, ikpu: l.ikpu || r.lines.find((x) => x.name === l.name)?.ikpu || '' }));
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

let onQueued: (() => void) | null = null;
/** Модуль кассы подписывается, чтобы отправить чек сразу после записи, не дожидаясь обхода очереди */
export function onFiscalQueued(fn: (() => void) | null) {
  onQueued = fn;
}
function notifyQueued() {
  onQueued?.();
}
