import { createSignal, onMount, Show } from 'solid-js';
import { addDays, formatUZS, todayISO } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { Chips, Field, MoneyInput, Segmented, fieldMsg, formRow } from '../../../solid/shared/ui';
import { Alert, Input } from '../../../solid/components/ui/parts.solid';
import CustomerPicker from '../../customers/components/CustomerPicker.solid';
import { debtPart, type PayMode, type PaymentChoice } from '../payments.choice';
import { OFF, loadOnlineConfig } from '../payments.config';
import OnlinePayBox from './OnlinePayBox.solid';

/**
 * Выбор оплаты (как PaymentPicker.tsx): наличные (со сдачей), карта, QR, в долг, смешанно. Логика выбора и расчёт
 * для сервера — payments.choice.ts.
 */
export default function PaymentPicker(props: {
  total: number;
  value: PaymentChoice;
  onChange: (v: PaymentChoice) => void;
  /** Сотрудник может записать в долг; false — «В долг» серое и сказано почему. Не задано — здесь в долг не продают, и кнопки нет */
  canDebt?: boolean;
  allowMixed?: boolean;
  /** Ошибка сервера про лимит/стоп-лист для администратора — показать поле причины */
  overrideError?: string;
  /** Отказ в долге (лимит, стоп-лист) — показать рядом с должником */
  debtError?: string;
}) {
  const { hasModule } = useAuth();
  const [online, setOnline] = createSignal(OFF);
  onMount(() => void loadOnlineConfig().then(setOnline));
  const debt = () => debtPart(props.value, props.total);
  // Модуль «Долги» выключен — «В долг» не предлагаем вовсе (а не серой кнопкой)
  const withDebts = () => hasModule('debts') && props.canDebt !== undefined;
  const modes = () => {
    const m: Array<{ value: PayMode; label: string; disabled?: boolean }> = [
      { value: 'cash', label: 'Наличные' },
      { value: 'card', label: 'Карта' },
      ...(online().on || props.value.mode === 'online' ? [{ value: 'online' as PayMode, label: 'QR' }] : []),
      ...(withDebts() ? [{ value: 'debt' as PayMode, label: 'В долг', disabled: !props.canDebt }] : []),
    ];
    if (props.allowMixed ?? true) m.push({ value: 'mixed', label: 'Смешанно' });
    return m;
  };
  const set = (patch: Partial<PaymentChoice>) => props.onChange({ ...props.value, ...patch });

  return (
    <div class="flex flex-col gap-2.5">
      <Field label="Способ оплаты *">
        <Segmented block options={modes()} value={props.value.mode} onChange={(mode) => set({ mode })} />
      </Field>
      <Show when={withDebts() && !props.canDebt}>
        <div class="text-[13px] text-muted-foreground">В долг записывает администратор. Кассиру это право даёт владелец: «Сотрудники» → «Права».</div>
      </Show>
      <Show when={props.value.mode === 'online' && props.total > 0}>
        <OnlinePayBox total={props.total} value={props.value.online} onChange={(o) => set({ online: o })} />
      </Show>
      <Show when={props.value.mode === 'cash' && props.total > 0}>
        <Field label="Дали наличными" hint="Пусто — в кассу пишется сумма чека">
          <MoneyInput value={props.value.tendered} onChange={(tendered) => set({ tendered })} />
        </Field>
        <Show when={props.value.tendered != null && props.value.tendered >= props.total}>
          <div class="text-[15px]">
            <Show when={props.value.tendered !== props.total} fallback={<span class="text-muted-foreground">Без сдачи</span>}>
              Сдача <b class="text-money-in tabular-nums print:text-black">{formatUZS((props.value.tendered ?? 0) - props.total)}</b>
            </Show>
          </div>
        </Show>
      </Show>
      <Show when={props.value.mode === 'mixed'}>
        <div class={formRow}>
          <Field label="Наличные">
            <MoneyInput value={props.value.cash} onChange={(cash) => set({ cash })} />
          </Field>
          <Field label="Карта">
            <MoneyInput value={props.value.card} onChange={(card) => set({ card })} />
          </Field>
        </div>
        <div class="text-muted-foreground" style={{ 'font-size': '14px' }}>
          <Show when={debt() > 0} fallback="Сумма закрыта полностью">
            <Show
              when={withDebts()}
              fallback={
                <>
                  Не хватает <b class="text-money-out print:text-black">{formatUZS(debt())}</b> — добавьте наличные или карту
                </>
              }
            >
              Остаток <b class="text-money-debt print:text-black">{formatUZS(debt())}</b> уйдёт в долг
            </Show>
          </Show>
        </div>
      </Show>
      <Show when={debt() > 0}>
        <CustomerPicker value={props.value.customer} onChange={(customer) => set({ customer })} label="Должник" required />
        <Field label="Срок возврата">
          <Chips
            options={[
              { value: '', label: 'Обычный срок' },
              { value: todayISO(), label: 'Сегодня' },
              { value: addDays(todayISO(), 7), label: '+7 дней' },
              { value: addDays(todayISO(), 30), label: '+30 дней' },
            ]}
            value={props.value.dueDate}
            onChange={(dueDate) => set({ dueDate })}
          />
        </Field>
        <Show when={props.value.customer.trustStatus === 'stop' || props.value.customer.trustStatus === 'watch'}>
          <Alert variant={props.value.customer.trustStatus === 'stop' ? 'danger' : 'warning'}>
            <span>
              {props.value.customer.trustStatus === 'stop' ? 'Клиент в стоп-листе: в долг — только администратор и с причиной.' : 'Клиент под наблюдением: долг записывает только администратор.'}
            </span>
          </Alert>
        </Show>
        <Show when={props.debtError}>
          <div class={fieldMsg}>{props.debtError}</div>
        </Show>
        <Show when={props.overrideError || props.value.overrideReason}>
          <Field label="Причина, чтобы всё равно записать долг *" error={props.overrideError}>
            <Input type="text" value={props.value.overrideReason} maxLength={200} placeholder="Вернёт в пятницу, ручается брат…" onInput={(e) => set({ overrideReason: e.currentTarget.value })} />
          </Field>
        </Show>
      </Show>
    </div>
  );
}
