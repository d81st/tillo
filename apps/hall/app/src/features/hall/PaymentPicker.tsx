import { Show } from 'solid-js';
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

export function PaymentPicker(props: { value: PayState; onChange: (v: PayState) => void; amount: number; balance?: number }) {
  const balance = () => props.balance ?? 0;
  const bal = () => fromBalance(props.value, props.amount, balance());
  const rest = () => props.amount - bal();
  const cash = () => toInt(props.value.cash);
  const bad = () => props.value.method === 'split' && props.value.cash !== '' && (cash() <= 0 || cash() >= rest());
  return (
    <div class="space-y-3">
      <Show when={balance() > 0}>
        <label class="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
          <input type="checkbox" class="size-5 accent-[var(--accent)]" checked={props.value.useBalance} onChange={(e) => props.onChange({ ...props.value, useBalance: e.currentTarget.checked })} />
          <span class="min-w-0 flex-1 text-sm font-semibold">
            С баланса
            <span class="block text-[12px] font-medium text-muted">на балансе {sum(balance())}</span>
          </span>
          <span class="num text-sm font-bold">{props.value.useBalance ? sum(bal()) : '—'}</span>
        </label>
      </Show>
      <Show when={rest() > 0}>
        <Show when={bal() > 0}>
          <div class="text-[13px] font-medium text-muted">
            Остальное <span class="num text-foreground">{sum(rest())}</span>:
          </div>
        </Show>
        <Segmented
          value={props.value.method}
          onChange={(method) => props.onChange({ ...props.value, method })}
          options={[
            { value: 'cash', label: 'Наличные' },
            { value: 'card', label: 'Карта' },
            { value: 'split', label: 'Частями' },
          ]}
        />
        <Show when={props.value.method === 'split'}>
          <Field label="Из них наличными" error={bad() ? 'Наличная часть — больше нуля и меньше суммы' : null} hint={cash() > 0 && cash() < rest() ? `Картой: ${num(rest() - cash())} сум` : 'Остальное — картой'}>
            <MoneyInput value={props.value.cash} onChange={(v) => props.onChange({ ...props.value, cash: v })} placeholder="0" />
          </Field>
        </Show>
      </Show>
    </div>
  );
}
