import { useState } from 'react';
import { formatUZS } from '../../../shared/format';
import { Field, MoneyInput, Segmented, Sheet, SheetActions, useAction, useFormError } from '../../../shared/ui';
import { money } from '../../../shared/validate';
import { Input } from '@/components/ui/input';
import type { EntryKind, PayrollRow } from '../payroll.types';
import { ENTRY_LABEL, monthTitle } from './PayBreakdown';
import * as payrollApi from '../payroll.api';

/** Ставки сотрудника: оклад в месяц и оплата за каждую открытую им смену */
export function RatesSheet({ r, onClose, onDone }: { r: PayrollRow; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [monthly, setMonthly] = useState<number | null>(r.monthly || null);
  const [perShift, setPerShift] = useState<number | null>(r.perShift || null);
  async function submit() {
    const res = await run(() => payrollApi.saveRates(r.userId, { monthly: monthly ?? 0, perShift: perShift ?? 0 }), { success: 'Ставки сохранены' });
    if (res) onDone();
  }
  return (
    <Sheet title={`Ставки — ${r.name}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      <Field label="Оклад в месяц" hint="Начисляется целиком за месяц, пока сотрудник не отключён. Пусто — без оклада">
        <MoneyInput value={monthly} onChange={setMonthly} />
      </Field>
      <Field label="За смену" hint="За каждую смену, которую сотрудник открыл. Удобно для кассиров на сменном графике">
        <MoneyInput value={perShift} onChange={setPerShift} />
      </Field>
      <p className="text-[13px] text-muted-foreground">Процент мастера задаётся в карточке сотрудника и услугах салона — здесь он считается сам с оплаченных визитов.</p>
    </Sheet>
  );
}

/** Премия, штраф, аванс или выплата за месяц */
export function EntrySheet({ r, month, kind, onClose, onDone }: { r: PayrollRow; month: string; kind: EntryKind; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const moneyKind = kind === 'advance' || kind === 'payout';
  const [amount, setAmount] = useState<number | null>(kind === 'payout' && r.due > 0 ? r.due : null);
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const [note, setNote] = useState('');
  const form = useFormError([
    ['amount', money(amount, 'Укажите сумму', 1)],
    ['note', !moneyKind && note.trim().length < 2 && (kind === 'bonus' ? 'За что премия?' : 'За что штраф?')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const res = await run(
      () => payrollApi.addEntry({ userId: r.userId, month, kind, amount, method: moneyKind ? method : undefined, note: note.trim() }),
      { success: `${ENTRY_LABEL[kind]}: ${formatUZS(amount ?? 0)}`, onError: form.handle },
    );
    if (res) onDone();
  }
  const title = { bonus: 'Премия', penalty: 'Штраф', advance: 'Аванс', payout: 'Выплата остатка' }[kind];
  return (
    <Sheet
      title={`${title} — ${r.name}`}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={moneyKind ? 'Выдать' : 'Записать'} onPrimary={submit} loading={pending} />}
    >
      <div className="text-[14px] text-muted-foreground">
        {monthTitle(month)} · начислено {formatUZS(r.accrued)} · к выплате {formatUZS(Math.max(0, r.due))}
      </div>
      <Field label="Сумма *" error={form.of('amount')} hint={kind === 'payout' ? 'Не больше остатка к выплате' : undefined}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      {moneyKind && (
        <Field label="Чем платим" error={form.of('method')} hint={method === 'cash' ? 'Деньги выдаются из кассы открытой смены — расход «Зарплата»' : 'Переводом или с карты — касса смены не меняется'}>
          <Segmented block value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Наличные из кассы' }, { value: 'card', label: 'Перевод' }]} />
        </Field>
      )}
      <Field label={moneyKind ? 'Комментарий' : 'За что *'} error={form.of('note')}>
        <Input type="text" value={note} maxLength={200} placeholder={kind === 'bonus' ? 'Лучшая смена недели' : kind === 'penalty' ? 'Опоздание 40 минут' : 'Необязательно'} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
