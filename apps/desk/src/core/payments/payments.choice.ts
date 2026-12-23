import { formatUZS, todayISO } from '../../shared/format';
import type { PayMethod, Settlement } from '../../shared/types';
import { emptyCustomer, type CustomerValue } from '../customers/customers.value';
import type { OnlinePayment } from './payments.types';

/** Выбор оплаты без разметки (PaymentPicker) */

export type PayMode = 'cash' | 'card' | 'online' | 'debt' | 'mixed';

export interface PaymentChoice {
  mode: PayMode;
  cash: number | null;
  card: number | null;
  /** Сколько клиент протянул наличными. Пусто — в кассу пишется сумма чека, сдача не считается */
  tendered: number | null;
  customer: CustomerValue;
  dueDate: string;
  /** Причина, если администратор превышает лимит клиента или пишет долг из стоп-листа */
  overrideReason: string;
  /** Оплата по QR: заявка, которую показали гостю */
  online: OnlinePayment | null;
}

export const initialChoice = (customer?: CustomerValue): PaymentChoice => ({
  mode: 'cash',
  cash: null,
  card: null,
  tendered: null,
  customer: customer ?? { ...emptyCustomer },
  dueDate: '',
  overrideReason: '',
  online: null,
});

/** Сколько уйдёт в долг при текущем выборе */
export function debtPart(c: PaymentChoice, total: number): number {
  if (c.mode === 'debt') return total;
  if (c.mode === 'mixed') return Math.max(0, total - (c.cash ?? 0) - (c.card ?? 0));
  return 0;
}

export function choiceError(c: PaymentChoice, total: number, canDebt: boolean): string | null {
  if (total <= 0) return null;
  if (c.mode === 'online') {
    if (!c.online || c.online.amount !== total || c.online.status === 'cancelled' || c.online.status === 'failed' || c.online.status === 'expired') return 'Покажите гостю QR на сумму счёта';
    if (c.online.status !== 'paid') return 'Ждём оплату по QR';
    return null;
  }
  if (c.mode === 'cash' && c.tendered != null && c.tendered < total) {
    return `Клиент дал меньше чека на ${formatUZS(total - c.tendered)}`;
  }
  if (c.mode === 'mixed') {
    const paid = (c.cash ?? 0) + (c.card ?? 0);
    if (paid > total) return `Оплата больше суммы на ${formatUZS(paid - total)}`;
  }
  const debt = debtPart(c, total);
  if (debt > 0) {
    if (!canDebt) return c.mode === 'mixed' ? `Не хватает ${formatUZS(debt)} — добавьте оплату: долг оформляет администратор` : 'Долг оформляет администратор';
    if (!c.customer.customerId && c.customer.customerName.trim().length < 2) return 'Укажите клиента для долга';
    if (c.dueDate && c.dueDate < todayISO()) return 'Срок возврата не может быть в прошлом';
  }
  return null;
}

/** Расчёт для сервера. payRest — «весь остаток этим способом» (сумма досчитывается на сервере). */
export function buildSettlement(c: PaymentChoice, total: number): { settlement: Settlement; payRest?: PayMethod } {
  const debt = {
    customerId: c.customer.customerId,
    customerName: c.customer.customerId ? undefined : c.customer.customerName.trim(),
    phone: c.customer.customerId ? undefined : c.customer.phone || undefined,
    dueDate: c.dueDate || undefined,
    overrideReason: c.overrideReason.trim() || undefined,
  };
  if (c.mode === 'cash' || c.mode === 'card') return { settlement: { payments: [] }, payRest: c.mode };
  // QR: вся сумма — уже оплаченной заявкой (сервер сверит сумму и проведёт её один раз)
  if (c.mode === 'online') return { settlement: { payments: c.online ? [{ method: 'online', amount: c.online.amount, onlinePaymentId: c.online.id }] : [] } };
  if (c.mode === 'debt') return { settlement: { payments: [], debt } };
  const payments: Settlement['payments'] = [];
  if (c.cash) payments.push({ method: 'cash', amount: c.cash });
  if (c.card) payments.push({ method: 'card', amount: c.card });
  const rest = total - (c.cash ?? 0) - (c.card ?? 0);
  return { settlement: { payments, debt: rest > 0 ? debt : undefined } };
}

/** Для фиксированной суммы (бар, предоплата): все части явно */
export function buildFixedSettlement(c: PaymentChoice, total: number): Settlement {
  const { settlement, payRest } = buildSettlement(c, total);
  if (payRest && total > 0) return { payments: [{ method: payRest, amount: total }] };
  return settlement;
}

/** Что сказать кассиру после оплаты: в долг ушло — не «принята вся сумма», иначе он ищет эти деньги в кассе */
export function paidText(total: number, debt: number, what = 'Оплата'): string {
  if (debt <= 0) return `${what} ${formatUZS(total)} принята`;
  if (debt >= total) return `Записано в долг ${formatUZS(debt)}`;
  return `Принято ${formatUZS(total - debt)}, в долг — ${formatUZS(debt)}`;
}

/** Оплату отменили: сколько отдать клиенту, а если при закрытии ему возвращали — сколько взять обратно */
export function refundText(back: { cash: number; card: number; online: number }): string {
  const side = (sign: 1 | -1) =>
    [back.cash * sign > 0 ? `${formatUZS(Math.abs(back.cash))} наличными` : '', back.card * sign > 0 ? `${formatUZS(Math.abs(back.card))} на карту` : ''].filter(Boolean).join(' и ');
  const [give, take] = [side(1), side(-1).replace('на карту', 'картой')];
  const qr = back.online > 0 ? `${formatUZS(back.online)} оплачено по QR — возьмите эту оплату в новый расчёт или верните гостю.` : '';
  return [give ? `Верните клиенту ${give}.` : '', qr, take ? `Возьмите с клиента ${take}: при закрытии ему возвращали.` : ''].filter(Boolean).join(' ');
}
