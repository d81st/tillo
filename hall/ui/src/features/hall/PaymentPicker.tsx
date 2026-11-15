import { num, sum, toInt } from '../../shared/format';
import type { Payment } from '../../shared/types';
import { Field, MoneyInput, Segmented } from '../../shared/ui';

/** Чем платит гость: с баланса (если у него аккаунт), наличными, картой или частями */

export interface PayState {
  method: 'cash' | 'card' | 'split';
  /** Наличная часть при оплате частями */
  cash: string;
  /** Списывать с баланса гостя, сколько есть */
  useBalance: boolean;
}

export const PAY_DEFAULT: PayState = { method: 'cash', cash: '', useBalance: true };

/** Сколько из суммы уйдёт с баланса */
const fromBalance = (pay: PayState, amount: number, balance: number): number => (pay.useBalance ? Math.min(balance, amount) : 0);

/** Оплата на сумму amount; balance — что лежит на балансе гостя. null — части не сходятся */
export function paymentOf(pay: PayState, amount: number, balance = 0): Payment | null {
  if (amount === 0) return {};
  const bal = fromBalance(pay, amount, balance);
  const rest = amount - bal;
  const out: Payment = bal > 0 ? { balance: bal } : {};
  if (rest === 0) return out;
  if (pay.method === 'cash') return { ...out, cash: rest };
  if (pay.method === 'card') return { ...out, card: rest };
  const cash = toInt(pay.cash);
  if (cash <= 0 || cash >= rest) return null;
  return { ...out, cash, card: rest - cash };
}

export function PaymentPicker({ value, onChange, amount, balance = 0 }: { value: PayState; onChange: (v: PayState) => void; amount: number; balance?: number }) {
  const bal = fromBalance(value, amount, balance);
  const rest = amount - bal;
  const cash = toInt(value.cash);
  const bad = value.method === 'split' && value.cash !== '' && (cash <= 0 || cash >= rest);
  return (
    <div className="space-y-3">
      {balance > 0 && (
        <label className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
          <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={value.useBalance} onChange={(e) => onChange({ ...value, useBalance: e.target.checked })} />
          <span className="min-w-0 flex-1 text-sm font-semibold">
            С баланса
            <span className="block text-[12px] font-medium text-muted">на балансе {sum(balance)}</span>
          </span>
          <span className="num text-sm font-bold">{value.useBalance ? sum(bal) : '—'}</span>
        </label>
      )}
      {rest > 0 && (
        <>
          {bal > 0 && (
            <div className="text-[13px] font-medium text-muted">
              Остальное <span className="num text-foreground">{sum(rest)}</span>:
            </div>
          )}
          <Segmented
            value={value.method}
            onChange={(method) => onChange({ ...value, method })}
            options={[
              { value: 'cash', label: 'Наличные' },
              { value: 'card', label: 'Карта' },
              { value: 'split', label: 'Частями' },
            ]}
          />
          {value.method === 'split' && (
            <Field label="Из них наличными" error={bad ? 'Наличная часть — больше нуля и меньше суммы' : null} hint={cash > 0 && cash < rest ? `Картой: ${num(rest - cash)} сум` : 'Остальное — картой'}>
              <MoneyInput value={value.cash} onChange={(v) => onChange({ ...value, cash: v })} placeholder="0" />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
