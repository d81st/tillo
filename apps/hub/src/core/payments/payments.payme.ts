import { timingSafeEqual } from 'node:crypto';
import type { NotificationInput, NotificationReply, StoredOnline } from './payments.providers.js';

/**
 * Payme Merchant API: Payme сам вызывает наш адрес (JSON-RPC) и спрашивает о заявке — можно ли её оплатить,
 * создаёт транзакцию, проводит или отменяет. Мы отвечаем по их правилам: всегда HTTP 200, ошибка — в поле error.
 * Заявка на сайте — online_payments; номер заявки — поле счёта (по умолчанию order_id). Суммы у Payme — в тийинах.
 * Состояние транзакции Payme хранится в provider_data заявки: state 1 — создана, 2 — проведена,
 * -1 — отменена до проведения, -2 — после.
 */

/** Сколько Payme ждёт проведения созданной транзакции — потом её нужно отменить (их правило: 12 часов) */
const TIMEOUT_MS = 12 * 60 * 60 * 1000;

type Msg = { ru: string; uz: string; en: string };
const msg = (ru: string, uz: string, en: string): Msg => ({ ru, uz, en });

const E = {
  auth: { code: -32504, message: msg('Недостаточно прав', 'Ruxsat yetarli emas', 'Insufficient privileges') },
  method: { code: -32601, message: msg('Метод не найден', 'Usul topilmadi', 'Method not found') },
  parse: { code: -32700, message: msg('Ошибка разбора запроса', "So'rovni o'qib bo'lmadi", 'Parse error') },
  amount: { code: -31001, message: msg('Неверная сумма', "Noto'g'ri summa", 'Incorrect amount') },
  notFound: { code: -31003, message: msg('Транзакция не найдена', 'Tranzaksiya topilmadi', 'Transaction not found') },
  cantCancel: { code: -31007, message: msg('Заказ выполнен, отмена невозможна', 'Buyurtma bajarilgan, bekor qilib bo‘lmaydi', 'Order completed, cannot cancel') },
  cantPerform: { code: -31008, message: msg('Операцию выполнить нельзя', "Amalni bajarib bo'lmaydi", 'Unable to perform operation') },
  order: { code: -31050, message: msg('Заказ не найден', 'Buyurtma topilmadi', 'Order not found') },
  orderClosed: { code: -31051, message: msg('Заказ уже оплачен или закрыт', "Buyurtma to'langan yoki yopilgan", 'Order already paid or closed') },
  orderBusy: { code: -31052, message: msg('По заказу уже идёт другая оплата', "Buyurtma bo'yicha boshqa to'lov bor", 'Another payment is in progress for this order') },
} as const;

interface PaymeState extends Record<string, unknown> {
  state?: number;
  create_time?: number;
  perform_time?: number;
  cancel_time?: number;
  reason?: number | null;
  payme_time?: number;
  payme_id?: string;
}

const ok = (id: unknown, result: unknown): NotificationReply => ({ status: 200, body: { jsonrpc: '2.0', id: id ?? null, result } });
const fail = (id: unknown, e: { code: number; message: Msg }, data?: string): NotificationReply => ({
  status: 200,
  body: { jsonrpc: '2.0', id: id ?? null, error: { code: e.code, message: e.message, ...(data ? { data } : {}) } },
});

/** Basic-авторизация Payme: «Paycom:<ключ кассы>». Принимаем рабочий ключ и ключ песочницы */
function authorized(header: string | undefined, secrets: Record<string, string>): boolean {
  const m = /^Basic\s+(.+)$/i.exec(header ?? '');
  if (!m) return false;
  const got = Buffer.from(m[1], 'base64').toString('utf8');
  return [secrets.key, secrets.testKey].filter(Boolean).some((k) => {
    const want = Buffer.from(`Paycom:${k}`);
    const have = Buffer.from(got);
    return want.length === have.length && timingSafeEqual(want, have);
  });
}

const view = (p: PaymeState, orderId: number) => ({
  create_time: p.create_time ?? 0,
  perform_time: p.perform_time ?? 0,
  cancel_time: p.cancel_time ?? 0,
  transaction: String(orderId),
  state: p.state ?? 0,
  reason: p.reason ?? null,
});

/** Заявку ещё можно оплатить: ждёт оплату и срок ссылки не вышел */
const open = (o: StoredOnline, now: number) => o.status === 'pending' && !(o.expiresAt && o.expiresAt.getTime() < now);

export async function paymeNotify(a: NotificationInput): Promise<NotificationReply> {
  const body = (a.body ?? {}) as { method?: unknown; params?: Record<string, unknown>; id?: unknown };
  const rpcId = body.id;
  if (!authorized(a.headers.authorization, a.secrets)) return fail(rpcId, E.auth);
  if (typeof body.method !== 'string' || typeof body.params !== 'object' || body.params === null) return fail(rpcId, E.parse);
  const p = body.params;
  const now = Date.now();
  const field = a.settings.accountField || 'order_id';

  /** Заявка по полю счёта и проверка суммы — для CheckPerformTransaction и CreateTransaction */
  const orderFor = async (): Promise<{ order: StoredOnline } | { error: NotificationReply }> => {
    const account = (p.account ?? {}) as Record<string, unknown>;
    const orderId = Number(account[field]);
    const order = Number.isSafeInteger(orderId) && orderId > 0 ? await a.store.byId(orderId) : null;
    if (!order) return { error: fail(rpcId, E.order, field) };
    if (Number(p.amount) !== order.amount * 100) return { error: fail(rpcId, E.amount) };
    return { order };
  };

  const byPaymeId = async () => (typeof p.id === 'string' && p.id ? a.store.byExternal(p.id) : null);
  const stateOf = (o: StoredOnline) => o.providerData as PaymeState;

  /** Созданная транзакция просрочена — отменяем её (причина 4 — по таймауту) */
  const expire = async (o: StoredOnline) => {
    const next = { ...stateOf(o), state: -1, cancel_time: now, reason: 4 };
    await a.store.markCancelled(o.id, 'Payme: истёк срок транзакции', next);
  };

  switch (body.method) {
    case 'CheckPerformTransaction': {
      const r = await orderFor();
      if ('error' in r) return r.error;
      if (!open(r.order, now)) return fail(rpcId, E.orderClosed, field);
      if (stateOf(r.order).state === 1) return fail(rpcId, E.orderBusy, field);
      return ok(rpcId, { allow: true });
    }

    case 'CreateTransaction': {
      const existing = await byPaymeId();
      if (existing) {
        const s = stateOf(existing);
        if (s.state !== 1) return fail(rpcId, E.cantPerform);
        if (now - (s.create_time ?? now) > TIMEOUT_MS) {
          await expire(existing);
          return fail(rpcId, E.cantPerform);
        }
        return ok(rpcId, { create_time: s.create_time, transaction: String(existing.id), state: 1 });
      }
      const r = await orderFor();
      if ('error' in r) return r.error;
      if (!open(r.order, now)) return fail(rpcId, E.orderClosed, field);
      // По заявке уже создана другая транзакция Payme — вторая не нужна
      if (stateOf(r.order).state === 1) return fail(rpcId, E.orderBusy, field);
      const next: PaymeState = { state: 1, create_time: now, payme_time: Number(p.time) || now, payme_id: String(p.id) };
      await a.store.update(r.order.id, { externalId: String(p.id), providerData: next });
      return ok(rpcId, { create_time: now, transaction: String(r.order.id), state: 1 });
    }

    case 'PerformTransaction': {
      const o = await byPaymeId();
      if (!o) return fail(rpcId, E.notFound);
      const s = stateOf(o);
      if (s.state === 2) return ok(rpcId, { transaction: String(o.id), perform_time: s.perform_time, state: 2 });
      if (s.state !== 1) return fail(rpcId, E.cantPerform);
      if (now - (s.create_time ?? now) > TIMEOUT_MS) {
        await expire(o);
        return fail(rpcId, E.cantPerform);
      }
      // Пока гость подтверждал, кассир отменил QR: отказ — и Payme не спишет деньги (ответили бы «принято» — они пропали бы у всех на глазах)
      if (o.status === 'cancelled' || o.status === 'failed') return fail(rpcId, E.cantPerform);
      const next = { ...s, state: 2, perform_time: now };
      // Деньги списаны у гостя — заявка оплачена (даже если ссылка уже истекла: гость заплатил на самом деле)
      if (!(await a.store.markPaid(o.id, next))) return fail(rpcId, E.cantPerform);
      return ok(rpcId, { transaction: String(o.id), perform_time: now, state: 2 });
    }

    case 'CancelTransaction': {
      const o = await byPaymeId();
      if (!o) return fail(rpcId, E.notFound);
      const s = stateOf(o);
      if (s.state === -1 || s.state === -2) return ok(rpcId, { transaction: String(o.id), cancel_time: s.cancel_time, state: s.state });
      if (s.state === 2) {
        // Деньги зачислены гостю на баланс или учтены в расчёте — возврат делает клуб сам, через кассу
        if (await a.store.bound(o.id)) return fail(rpcId, E.cantCancel);
        // Оплачено, но ни в один расчёт не попало (чек удалили, гость передумал) — клуб возвращает деньги в кабинете Payme
        const back = { ...s, state: -2, cancel_time: now, reason: Number(p.reason) || null };
        await a.store.markCancelled(o.id, 'Payme вернул деньги гостю', back);
        return ok(rpcId, { transaction: String(o.id), cancel_time: now, state: -2 });
      }
      const next = { ...s, state: -1, cancel_time: now, reason: Number(p.reason) || null };
      await a.store.markCancelled(o.id, `Payme отменил оплату (причина ${p.reason ?? '—'})`, next);
      return ok(rpcId, { transaction: String(o.id), cancel_time: now, state: -1 });
    }

    case 'CheckTransaction': {
      const o = await byPaymeId();
      if (!o) return fail(rpcId, E.notFound);
      return ok(rpcId, view(stateOf(o), o.id));
    }

    case 'GetStatement': {
      const from = Number(p.from);
      const to = Number(p.to);
      const list = await a.store.statement(from, to);
      return ok(rpcId, {
        transactions: list.map((o) => {
          const s = stateOf(o);
          return {
            id: s.payme_id ?? o.externalId,
            time: s.payme_time ?? s.create_time ?? 0,
            amount: o.amount * 100,
            account: { [field]: String(o.id) },
            ...view(s, o.id),
            receivers: null,
          };
        }),
      });
    }

    default:
      return fail(rpcId, E.method);
  }
}
