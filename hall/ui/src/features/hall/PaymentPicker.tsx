import { num, toInt } from '../../shared/format';
import type { Payment } from '../../shared/types';
import { Field, MoneyInput, Segmented } from '../../shared/ui';

/** Чем платит гость: наличными, картой или частями */

export interface PayState {
  method: 'cash' | 'card' | 'split';
  /** Наличная часть при оплате частями */
  cash: string;
}

export const PAY_DEFAULT: PayState = { method: 'cash', cash: '' };

/** Оплата на сумму amount; null — части не сходятся */
export function paymentOf(pay: PayState, amount: number): Payment | null {
  if (amount === 0) return {};
  if (pay.method === 'cash') return { cash: amount };
  if (pay.method === 'card') return { card: amount };
  const cash = toInt(pay.cash);
  if (cash <= 0 || cash >= amount) return null;
  return { cash, card: amount - cash };
}

export function PaymentPicker({ value, onChange, amount }: { value: PayState; onChange: (v: PayState) => void; amount: number }) {
  const cash = toInt(value.cash);
  const bad = value.method === 'split' && value.cash !== '' && (cash <= 0 || cash >= amount);
  return (
    <div className="space-y-3">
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
        <Field label="Из них наличными" error={bad ? 'Наличная часть — больше нуля и меньше всей суммы' : null} hint={cash > 0 && cash < amount ? `Картой: ${num(amount - cash)} сум` : 'Остальное — картой'}>
          <MoneyInput value={value.cash} onChange={(v) => onChange({ ...value, cash: v })} placeholder="0" />
        </Field>
      )}
    </div>
  );
}
