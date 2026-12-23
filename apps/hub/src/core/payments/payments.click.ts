import { createHash, timingSafeEqual } from 'node:crypto';
import type { NotificationInput, NotificationReply, StoredOnline } from './payments.providers.js';

/**
 * Click Shop API: Click присылает на наш адрес два запроса (форма application/x-www-form-urlencoded):
 * подготовку (action=0) — можно ли оплатить заявку, и завершение (action=1) — деньги списаны или нет.
 * Подпись — md5 от полей и секретного ключа. Ответ — JSON, ошибка — в поле error (отрицательное число).
 * Номер заявки на сайте — merchant_trans_id, суммы — в сумах (могут прийти как «1000.00»).
 */

const ERR = {
  ok: [0, 'Success'],
  sign: [-1, 'SIGN CHECK FAILED!'],
  amount: [-2, 'Incorrect parameter amount'],
  action: [-3, 'Action not found'],
  paid: [-4, 'Already paid'],
  order: [-5, 'User does not exist'],
  trans: [-6, 'Transaction does not exist'],
  request: [-8, 'Error in request from click'],
  cancelled: [-9, 'Transaction cancelled'],
} as const;

const md5 = (s: string) => createHash('md5').update(s).digest('hex');

function signOk(want: string, got: string): boolean {
  const a = Buffer.from(want);
  const b = Buffer.from(String(got).toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

const open = (o: StoredOnline, now: number) => o.status === 'pending' && !(o.expiresAt && o.expiresAt.getTime() < now);

export async function clickNotify(a: NotificationInput): Promise<NotificationReply> {
  const f = (a.body ?? {}) as Record<string, string | undefined>;
  const s = (k: string) => String(f[k] ?? '');
  const action = s('action');
  const orderId = Number(s('merchant_trans_id'));
  const reply = (e: readonly [number, string], extra: Record<string, unknown> = {}): NotificationReply => ({
    status: 200,
    body: { click_trans_id: Number(s('click_trans_id')) || 0, merchant_trans_id: s('merchant_trans_id'), ...extra, error: e[0], error_note: e[1] },
  });

  const required = ['click_trans_id', 'service_id', 'merchant_trans_id', 'amount', 'action', 'sign_time', 'sign_string'];
  if (required.some((k) => !s(k)) || (action === '1' && !s('merchant_prepare_id'))) return reply(ERR.request);
  if (action !== '0' && action !== '1') return reply(ERR.action);
  if (a.settings.serviceId && s('service_id') !== a.settings.serviceId) return reply(ERR.request);

  const secret = a.secrets.secretKey ?? '';
  const parts = [s('click_trans_id'), s('service_id'), secret, s('merchant_trans_id'), ...(action === '1' ? [s('merchant_prepare_id')] : []), s('amount'), action, s('sign_time')];
  if (!secret || !signOk(md5(parts.join('')), s('sign_string'))) return reply(ERR.sign);

  const order = Number.isSafeInteger(orderId) && orderId > 0 ? await a.store.byId(orderId) : null;
  if (!order) return reply(ERR.order);
  if (Math.round(Number(s('amount')) * 100) !== order.amount * 100) return reply(ERR.amount);
  const now = Date.now();

  if (action === '0') {
    if (order.status === 'paid') return reply(ERR.paid);
    if (!open(order, now)) return reply(ERR.cancelled);
    await a.store.update(order.id, { externalId: `click-${s('click_trans_id')}`, providerData: { click_trans_id: s('click_trans_id'), click_paydoc_id: s('click_paydoc_id'), prepared_at: now } });
    return reply(ERR.ok, { merchant_prepare_id: order.id });
  }

  // Завершение: подготовка должна быть та же самая
  if (Number(s('merchant_prepare_id')) !== order.id || order.providerData.click_trans_id !== s('click_trans_id')) return reply(ERR.trans);
  if (order.status === 'paid') return reply(ERR.paid, { merchant_confirm_id: order.id });
  if (order.status === 'cancelled' || order.status === 'failed') return reply(ERR.cancelled);
  // Click сообщает, что списать не удалось (error < 0) — заявка отменена
  if (Number(s('error')) < 0) {
    await a.store.markCancelled(order.id, `Click: ${s('error_note') || 'оплата не прошла'}`.slice(0, 300), { click_error: s('error') });
    return reply(ERR.cancelled);
  }
  // Деньги списаны — заявка оплачена (даже если срок ссылки вышел: гость заплатил на самом деле)
  if (!(await a.store.markPaid(order.id, { completed_at: now }))) return reply(ERR.cancelled);
  return reply(ERR.ok, { merchant_confirm_id: order.id });
}
