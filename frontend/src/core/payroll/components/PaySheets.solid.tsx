/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import { Field, MoneyInput, Segmented, Sheet, SheetActions, useAction, useFormError } from '../../../solid/shared/ui';
import { Input } from '../../../solid/components/ui/parts.solid';
import { money } from '../../../shared/validate';
import type { EntryKind, PayrollRow } from '../payroll.types';
import { ENTRY_LABEL, monthTitle } from '../payroll.format';
import * as payrollApi from '../payroll.api';

/** Ставки сотрудника (как RatesSheet в PaySheets.tsx): оклад в месяц и оплата за каждую открытую им смену */
export function RatesSheet(props: { r: PayrollRow; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [monthly, setMonthly] = createSignal<number | null>(props.r.monthly || null);
  const [perShift, setPerShift] = createSignal<number | null>(props.r.perShift || null);
  async function submit() {
    const res = await run(() => payrollApi.saveRates(props.r.userId, { monthly: monthly() ?? 0, perShift: perShift() ?? 0 }), { success: 'Ставки сохранены' });
    if (res) props.onDone();
  }
  return (
    <Sheet title={`Ставки — ${props.r.name}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={submit} loading={pending()} />}>
      <Field label="Оклад в месяц" hint="Начисляется целиком за месяц, пока сотрудник не отключён. Пусто — без оклада">
        <MoneyInput value={monthly()} onChange={setMonthly} />
      </Field>
      <Field label="За смену" hint="За каждую смену, которую сотрудник открыл. Удобно для кассиров на сменном графике">
        <MoneyInput value={perShift()} onChange={setPerShift} />
      </Field>
      <p class="text-[13px] text-muted-foreground">Процент мастера задаётся в карточке сотрудника и услугах салона — здесь он считается сам с оплаченных визитов.</p>
    </Sheet>
  );
}

/** Премия, штраф, аванс или выплата за месяц (как EntrySheet в PaySheets.tsx) */
export function EntrySheet(props: { r: PayrollRow; month: string; kind: EntryKind; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const kind = props.kind;
  const moneyKind = kind === 'advance' || kind === 'payout';
  const [amount, setAmount] = createSignal<number | null>(kind === 'payout' && props.r.due > 0 ? props.r.due : null);
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const [note, setNote] = createSignal('');
  const form = useFormError(() => [
    ['amount', money(amount(), 'Укажите сумму', 1)],
    ['note', !moneyKind && note().trim().length < 2 && (kind === 'bonus' ? 'За что премия?' : 'За что штраф?')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const res = await run(
      () => payrollApi.addEntry({ userId: props.r.userId, month: props.month, kind, amount: amount(), method: moneyKind ? method() : undefined, note: note().trim() }),
      { success: `${ENTRY_LABEL[kind]}: ${formatUZS(amount() ?? 0)}`, onError: form.handle },
    );
    if (res) props.onDone();
  }
  const title = { bonus: 'Премия', penalty: 'Штраф', advance: 'Аванс', payout: 'Выплата остатка' }[kind];
  return (
    <Sheet
      title={`${title} — ${props.r.name}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={moneyKind ? 'Выдать' : 'Записать'} onPrimary={submit} loading={pending()} />}
    >
      <div class="text-[14px] text-muted-foreground">
        {monthTitle(props.month)} · начислено {formatUZS(props.r.accrued)} · к выплате {formatUZS(Math.max(0, props.r.due))}
      </div>
      <Field label="Сумма *" error={form.of('amount')} hint={kind === 'payout' ? 'Не больше остатка к выплате' : undefined}>
        <MoneyInput value={amount()} onChange={setAmount} />
      </Field>
      <Show when={moneyKind}>
        <Field label="Чем платим" error={form.of('method')} hint={method() === 'cash' ? 'Деньги выдаются из кассы открытой смены — расход «Зарплата»' : 'Переводом или с карты — касса смены не меняется'}>
          <Segmented
            block
            value={method()}
            onChange={setMethod}
            options={[
              { value: 'cash', label: 'Наличные из кассы' },
              { value: 'card', label: 'Перевод' },
            ]}
          />
        </Field>
      </Show>
      <Field label={moneyKind ? 'Комментарий' : 'За что *'} error={form.of('note')}>
        <Input type="text" value={note()} maxLength={200} placeholder={kind === 'bonus' ? 'Лучшая смена недели' : kind === 'penalty' ? 'Опоздание 40 минут' : 'Необязательно'} onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
