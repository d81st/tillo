import { useAuth } from '../../../shared/auth';
import { addDays, formatUZS, todayISO } from '../../../shared/format';
import { Chips, Field, MoneyInput, Segmented, fieldMsg, formRow } from '../../../shared/ui';
import type { PayMethod, Settlement } from '../../../shared/types';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../customers';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import type { OnlinePayment } from '../payments.types';
import { useOnlineConfig } from '../payments.online';
import OnlinePayBox from './OnlinePayBox';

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

export default function PaymentPicker({
  total,
  value,
  onChange,
  canDebt,
  allowMixed = true,
  overrideError,
  debtError,
}: {
  total: number;
  value: PaymentChoice;
  onChange: (v: PaymentChoice) => void;
  canDebt: boolean;
  allowMixed?: boolean;
  /** Ошибка сервера про лимит/стоп-лист для администратора — показать поле причины */
  overrideError?: string;
  /** Отказ в долге (лимит, стоп-лист) — показать рядом с должником */
  debtError?: string;
}) {
  const debt = debtPart(value, total);
  // Модуль «Долги» выключен — «В долг» не предлагаем вовсе (а не серой кнопкой)
  const withDebts = useAuth().hasModule('debts');
  const online = useOnlineConfig();
  const modes: Array<{ value: PayMode; label: string; disabled?: boolean }> = [
    { value: 'cash', label: 'Наличные' },
    { value: 'card', label: 'Карта' },
    ...(online.on || value.mode === 'online' ? [{ value: 'online' as PayMode, label: 'QR' }] : []),
    ...(withDebts ? [{ value: 'debt' as PayMode, label: 'В долг', disabled: !canDebt }] : []),
  ];
  if (allowMixed) modes.push({ value: 'mixed', label: 'Смешанно' });

  return (
    <div className="flex flex-col gap-2.5">
      <Field label="Способ оплаты *">
        <Segmented block options={modes} value={value.mode} onChange={(mode) => onChange({ ...value, mode })} />
      </Field>
      {value.mode === 'online' && total > 0 && <OnlinePayBox total={total} value={value.online} onChange={(o) => onChange({ ...value, online: o })} />}
      {value.mode === 'cash' && total > 0 && (
        <>
          <Field label="Дали наличными" hint="Пусто — в кассу пишется сумма чека">
            <MoneyInput value={value.tendered} onChange={(tendered) => onChange({ ...value, tendered })} />
          </Field>
          {value.tendered != null && value.tendered >= total && (
            <div className="text-[15px]">
              {value.tendered === total ? (
                <span className="text-muted-foreground">Без сдачи</span>
              ) : (
                <>
                  Сдача <b className="text-money-in tabular-nums print:text-black">{formatUZS(value.tendered - total)}</b>
                </>
              )}
            </div>
          )}
        </>
      )}
      {value.mode === 'mixed' && (
        <div className={formRow}>
          <Field label="Наличные">
            <MoneyInput value={value.cash} onChange={(cash) => onChange({ ...value, cash })} />
          </Field>
          <Field label="Карта">
            <MoneyInput value={value.card} onChange={(card) => onChange({ ...value, card })} />
          </Field>
        </div>
      )}
      {value.mode === 'mixed' && (
        <div className="text-muted-foreground" style={{ fontSize: 14 }}>
          {debt > 0 && !withDebts ? (
            <>
              Не хватает <b className="text-money-out print:text-black">{formatUZS(debt)}</b> — добавьте наличные или карту
            </>
          ) : debt > 0 ? (
            <>
              Остаток <b className="text-money-debt print:text-black">{formatUZS(debt)}</b> уйдёт в долг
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
                { value: '', label: 'Срок клуба' },
                { value: todayISO(), label: 'Сегодня' },
                { value: addDays(todayISO(), 7), label: '+7 дней' },
                { value: addDays(todayISO(), 30), label: '+30 дней' },
              ]}
              value={value.dueDate}
              onChange={(dueDate) => onChange({ ...value, dueDate })}
            />
          </Field>
          {(value.customer.trustStatus === 'stop' || value.customer.trustStatus === 'watch') && (
            <Alert variant={value.customer.trustStatus === 'stop' ? 'danger' : 'warning'}>
              <span>
                {value.customer.trustStatus === 'stop'
                  ? 'Клиент в стоп-листе: в долг — только администратор и с причиной.'
                  : 'Клиент под наблюдением: долг записывает только администратор.'}
              </span>
            </Alert>
          )}
          {debtError && <div className={fieldMsg}>{debtError}</div>}
          {(overrideError || value.overrideReason) && (
            <Field label="Причина, чтобы всё равно записать долг *" error={overrideError}>
              <Input type="text" value={value.overrideReason} maxLength={200} placeholder="Вернёт в пятницу, ручается брат…" onChange={(e) => onChange({ ...value, overrideReason: e.target.value })} />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
