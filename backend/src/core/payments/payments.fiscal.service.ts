import { asSystem, query } from '../../db/pool.js';
import { num } from '../lib/db.js';
import { decryptSecrets } from '../lib/secrets.js';
import { onFiscalQueued, type FiscalLine } from '../lib/fiscal.js';
import { HttpError } from '../../middleware/errors.js';
import { fiscalProvider } from './payments.providers.js';
import type { FiscalReceiptView } from './payments.types.js';
import { reportFailure } from '../alerts/index.js';
import { changed } from '../live/index.js';

/**
 * Чек отправлен, не пробился или ждёт: открытые «Настройки → Оплата и чеки» обновятся сами. Очередь обходится
 * в фоне, без вошедшего сотрудника, — бизнес указываем явно.
 */
function seen<T>(businessId: number, out: T): T {
  changed('fiscal', businessId);
  return out;
}

/**
 * Отправка чеков в виртуальную кассу. Касса может не ответить (сеть, сбой оператора) — оплата от этого не страдает:
 * чек остаётся в очереди и уходит повтором с растущей паузой. После 8 неудачных попыток — «не пробит»,
 * владелец видит его в настройках и может отправить снова.
 */

const BACKOFF_MIN = [1, 2, 5, 15, 30, 60, 180];
const MAX_ATTEMPTS = 8;

interface QueueRow {
  id: number;
  business_id: number;
  kind: 'sale' | 'refund';
  total: string;
  cash: string;
  cashless: string;
  lines: FiscalLine[];
  attempts: number;
  refund_of: number | null;
  created_at: Date;
  integ_provider: string | null;
  settings: Record<string, string> | null;
  secrets: string | null;
  is_active: boolean | null;
  orig_status: string | null;
  orig_sign: string | null;
  orig_no: string | null;
}

async function postpone(id: number, minutes: number, error: string, countAttempt: boolean) {
  await query(
    `UPDATE fiscal_receipts SET next_try_at = now() + make_interval(mins => $2), error = $3, attempts = attempts + $4 WHERE id = $1`,
    [id, minutes, error.slice(0, 300), countAttempt ? 1 : 0],
  );
}

async function processOne(id: number): Promise<'done' | 'failed' | 'postponed'> {
  const { rows } = await query<QueueRow>(
    `SELECT r.id, r.business_id, r.kind, r.total, r.cash, r.cashless, r.lines, r.attempts, r.refund_of, r.created_at,
            i.provider AS integ_provider, i.settings, i.secrets, i.is_active,
            o.status AS orig_status, o.fiscal_sign AS orig_sign, o.receipt_no AS orig_no
     FROM fiscal_receipts r
     LEFT JOIN integrations i ON i.business_id = r.business_id AND i.kind = 'fiscal'
     LEFT JOIN fiscal_receipts o ON o.id = r.refund_of
     WHERE r.id = $1 AND r.status = 'pending'`,
    [id],
  );
  const r = rows[0];
  if (!r) return 'postponed';
  const prov = r.integ_provider && r.is_active ? fiscalProvider(r.integ_provider) : null;
  if (!prov?.ready) {
    // Кассу отключили — чек ждёт, попытки не тратим
    await postpone(id, 30, 'Касса отключена в настройках — чек ждёт подключения', false);
    return seen(r.business_id, 'postponed');
  }
  if (r.refund_of && r.orig_status !== 'done') {
    if (r.orig_status === 'failed' || r.orig_status === 'cancelled') {
      await query(`UPDATE fiscal_receipts SET status = 'failed', error = 'Исходный чек не пробит — возврат не отправлен' WHERE id = $1`, [id]);
      return seen(r.business_id, 'failed');
    }
    await postpone(id, 1, 'Ждёт, пока пробьётся исходный чек', false);
    return seen(r.business_id, 'postponed');
  }
  try {
    const res = await prov.send({
      id: r.id,
      kind: r.kind,
      total: num(r.total),
      cash: num(r.cash),
      cashless: num(r.cashless),
      lines: r.lines,
      refundOf: r.refund_of ? { fiscalSign: r.orig_sign ?? '', receiptNo: r.orig_no ?? '' } : null,
      settings: r.settings ?? {},
      secrets: decryptSecrets(r.secrets ?? ''),
      createdAt: r.created_at,
    });
    await query(
      `UPDATE fiscal_receipts SET status = 'done', provider = $2, fiscal_sign = $3, receipt_no = $4, receipt_url = $5, done_at = now(), attempts = attempts + 1, error = '' WHERE id = $1`,
      [id, prov.id, res.fiscalSign.slice(0, 200), res.receiptNo.slice(0, 60), res.receiptUrl.slice(0, 500)],
    );
    return seen(r.business_id, 'done');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const attempts = r.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      await query(`UPDATE fiscal_receipts SET status = 'failed', attempts = $2, error = $3 WHERE id = $1`, [id, attempts, message.slice(0, 300)]);
      return seen(r.business_id, 'failed');
    }
    await postpone(id, BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)], message, true);
    return seen(r.business_id, 'postponed');
  }
}

/**
 * Один обход очереди по всем бизнесам (или по одному). Чеки сначала «арендуются» на 2 минуты —
 * два сервера не отправят один чек дважды, а упавший посреди отправки обход повторится сам.
 */
export async function processFiscalQueue(opts: { limit?: number; businessId?: number } = {}): Promise<{ done: number; failed: number; postponed: number }> {
  return asSystem(async () => {
    const params: unknown[] = [opts.limit ?? 20];
    if (opts.businessId) params.push(opts.businessId);
    const { rows } = await query<{ id: number }>(
      `UPDATE fiscal_receipts SET next_try_at = now() + interval '2 minutes'
       WHERE id IN (SELECT id FROM fiscal_receipts WHERE status = 'pending' AND next_try_at <= now() ${opts.businessId ? 'AND business_id = $2' : ''}
                    ORDER BY next_try_at, id LIMIT $1 FOR UPDATE SKIP LOCKED)
       RETURNING id`,
      params,
    );
    const out = { done: 0, failed: 0, postponed: 0 };
    for (const { id } of rows.sort((a, b) => a.id - b.id)) out[await processOne(id)] += 1;
    return out;
  });
}

let timer: NodeJS.Timeout | null = null;
let kickTimer: NodeJS.Timeout | null = null;
let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    await processFiscalQueue();
  } catch (err) {
    console.error('Fiscal queue:', err instanceof Error ? err.message : err);
    void reportFailure('очередь фискальных чеков', err);
  } finally {
    running = false;
  }
}

/** Обход очереди раз в 30 секунд и сразу после новой оплаты (через полторы секунды — транзакция уже записана) */
export function startFiscalWorker() {
  if (timer) return;
  timer = setInterval(() => void tick(), 30_000);
  timer.unref();
  onFiscalQueued(() => {
    if (kickTimer) clearTimeout(kickTimer);
    kickTimer = setTimeout(() => void tick(), 1500);
    kickTimer.unref();
  });
}

interface ReceiptRow {
  id: number;
  kind: 'sale' | 'refund';
  status: FiscalReceiptView['status'];
  provider: string;
  source: string;
  title: string;
  total: string;
  cash: string;
  cashless: string;
  sale_id: number | null;
  ref_type: string | null;
  ref_id: number | null;
  attempts: number;
  next_try_at: Date | null;
  fiscal_sign: string;
  receipt_url: string;
  receipt_no: string;
  error: string;
  created_at: Date;
  done_at: Date | null;
}

const RECEIPT_COLS = `id, kind, status, provider, source, title, total, cash, cashless, sale_id, ref_type, ref_id, attempts, next_try_at,
                      fiscal_sign, receipt_url, receipt_no, error, created_at, done_at`;

function receiptView(r: ReceiptRow): FiscalReceiptView {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    provider: r.provider,
    source: r.source,
    title: r.title,
    total: num(r.total),
    cash: num(r.cash),
    cashless: num(r.cashless),
    saleId: r.sale_id,
    ref: r.ref_type && r.ref_id ? { type: r.ref_type, id: r.ref_id } : null,
    attempts: r.attempts,
    nextTryAt: r.status === 'pending' ? (r.next_try_at?.toISOString() ?? null) : null,
    fiscalSign: r.fiscal_sign,
    receiptUrl: r.receipt_url,
    receiptNo: r.receipt_no,
    error: r.error,
    createdAt: r.created_at.toISOString(),
    doneAt: r.done_at?.toISOString() ?? null,
  };
}

export async function listReceipts(status: 'all' | 'pending' | 'done' | 'failed' | 'cancelled'): Promise<FiscalReceiptView[]> {
  const { rows } = await query<ReceiptRow>(
    `SELECT ${RECEIPT_COLS} FROM fiscal_receipts WHERE business_id = app_business_id() ${status === 'all' ? '' : 'AND status = $1'} ORDER BY id DESC LIMIT 100`,
    status === 'all' ? [] : [status],
  );
  return rows.map(receiptView);
}

export async function fiscalSummary(): Promise<{ pending: number; failed: number; doneToday: number }> {
  const { rows } = await query<{ pending: number; failed: number; done_today: number }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
            COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
            COUNT(*) FILTER (WHERE status = 'done' AND done_at > now() - interval '1 day')::int AS done_today
     FROM fiscal_receipts WHERE business_id = app_business_id()`,
  );
  return { pending: rows[0].pending, failed: rows[0].failed, doneToday: rows[0].done_today };
}

/** «Отправить снова»: не пробитый чек — в начало очереди и сразу в кассу */
export async function retryReceipt(id: number): Promise<FiscalReceiptView> {
  const { rows } = await query<{ business_id: number }>(
    `UPDATE fiscal_receipts SET status = 'pending', next_try_at = now(), attempts = 0, error = ''
     WHERE id = $1 AND business_id = app_business_id() AND status IN ('failed', 'pending') RETURNING business_id`,
    [id],
  );
  if (!rows[0]) throw new HttpError(409, 'Этот чек уже пробит или отменён', 'NOT_RETRYABLE');
  await processFiscalQueue({ businessId: rows[0].business_id, limit: 10 });
  const r = await query<ReceiptRow>(`SELECT ${RECEIPT_COLS} FROM fiscal_receipts WHERE id = $1`, [id]);
  return receiptView(r.rows[0]);
}
