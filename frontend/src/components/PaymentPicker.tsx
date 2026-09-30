import { addDays, formatUZS, todayISO } from '../shared/format';
import { Chips, Field, MoneyInput, Segmented } from '../shared/ui';
import type { PayMethod, Settlement } from '../shared/types';
import CustomerPicker, { emptyCustomer, type CustomerValue } from './CustomerPicker';

export type PayMode = 'cash' | 'card' | 'debt' | 'mixed';

export interface PaymentChoice {
  mode: PayMode;
  cash: number | null;
  card: number | null;
  customer: CustomerValue;
  dueDate: string;
}

export const initialChoice = (customer?: CustomerValue): PaymentChoice => ({
  mode: 'cash',
  cash: null,
  card: null,
  customer: customer ?? { ...emptyCustomer },
  dueDate: '',
});

/** Сколько уйдёт в долг при текущем выборе */
export function debtPart(c: PaymentChoice, total: number): number {
  if (c.mode === 'debt') return total;
  if (c.mode === 'mixed') return Math.max(0, total - (c.cash ?? 0) - (c.card ?? 0));
  return 0;
}

export function choiceError(c: PaymentChoice, total: number, canDebt: boolean): string | null {
  if (total <= 0) return null;
  if (c.mode === 'mixed') {
    const paid = (c.cash ?? 0) + (c.card ?? 0);
    if (paid > total) return `Оплата больше суммы на ${formatUZS(paid - total)}`;
  }
  const debt = debtPart(c, total);
  if (debt > 0) {
    if (!canDebt) return 'Нет права оформлять долг';
    if (!c.customer.customerId && c.customer.customerName.trim().length < 2) return 'Укажите клиента для долга';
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
  };
  if (c.mode === 'cash' || c.mode === 'card') return { settlement: { payments: [] }, payRest: c.mode };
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

export default function PaymentPicker({
  total,
  value,
  onChange,
  canDebt,
  allowMixed = true,
}: {
  total: number;
  value: PaymentChoice;
  onChange: (v: PaymentChoice) => void;
  canDebt: boolean;
  allowMixed?: boolean;
}) {
  const debt = debtPart(value, total);
  const modes: Array<{ value: PayMode; label: string; disabled?: boolean }> = [
    { value: 'cash', label: 'Наличные' },
    { value: 'card', label: 'Карта' },
    { value: 'debt', label: 'В долг', disabled: !canDebt },
  ];
  if (allowMixed) modes.push({ value: 'mixed', label: 'Смешанно' });

  return (
    <div className="stack">
      <Field label="Способ оплаты *">
        <Segmented block options={modes} value={value.mode} onChange={(mode) => onChange({ ...value, mode })} />
      </Field>
      {value.mode === 'mixed' && (
        <div className="form-row">
          <Field label="Наличные">
            <MoneyInput value={value.cash} onChange={(cash) => onChange({ ...value, cash })} />
          </Field>
          <Field label="Карта">
            <MoneyInput value={value.card} onChange={(card) => onChange({ ...value, card })} />
          </Field>
        </div>
      )}
      {value.mode === 'mixed' && (
        <div className="muted" style={{ fontSize: 14 }}>
          {debt > 0 ? (
            <>
              Остаток <b className="money-debt">{formatUZS(debt)}</b> уйдёт в долг
            </>
          ) : (
            'Сумма закрыта полностью'
          )}
        </div>
      )}
      {debt > 0 && (
        <>
          <CustomerPicker value={value.customer} onChange={(customer) => onChange({ ...value, customer })} label="Должник" required />
          <Field label="Срок возврата">
            <Chips
              options={[
                { value: '', label: 'Без срока' },
                { value: todayISO(), label: 'Сегодня' },
                { value: addDays(todayISO(), 7), label: '+7 дней' },
                { value: addDays(todayISO(), 30), label: '+30 дней' },
              ]}
              value={value.dueDate}
              onChange={(dueDate) => onChange({ ...value, dueDate })}
            />
          </Field>
        </>
      )}
    </div>
  );
}
