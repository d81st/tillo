import { useState } from 'react';
import { EXPENSE_LABELS } from '../../../shared/format';
import { Chips, Field, MoneyInput, Segmented, Sheet, SheetActions, useAction, useFormError } from '../../../shared/ui';
import type { ExpenseCategory } from '../../../shared/types';
import { money } from '../../../shared/validate';
import { Input } from '@/components/ui/input';
import * as expensesApi from '../expenses.api';

export default function ExpenseSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(null);
  const [category, setCategory] = useState<ExpenseCategory>('purchase');
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const [comment, setComment] = useState('');
  const form = useFormError([['amount', money(amount, 'Укажите сумму расхода')]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () => expensesApi.createExpense({ amount: amount ?? 0, category, paymentMethod: method, comment: comment.trim() }),
      { success: 'Расход записан', onError: form.handle },
    );
    if (r) onDone();
  }
  return (
    <Sheet
      title="Новый расход"
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText="Добавить" onPrimary={submit} loading={pending} />}
    >
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} autoFocus />
      </Field>
      <Field label="Категория *" error={form.of('category')}>
        <Chips options={(Object.keys(EXPENSE_LABELS) as ExpenseCategory[]).filter((c) => c !== 'prize').map((c) => ({ value: c, label: EXPENSE_LABELS[c] }))} value={category} onChange={setCategory} />
      </Field>
      <Field label="Оплачено *" hint={method === 'cash' ? 'Уменьшит наличные в кассе смены' : 'Уменьшит баланс по карте'} error={form.of('paymentMethod')}>
        <Segmented block value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Наличными' }, { value: 'card', label: 'Картой' }]} />
      </Field>
      <Field label="Комментарий">
        <Input type="text" value={comment} maxLength={300} placeholder="Вода, 2 упаковки" onChange={(e) => setComment(e.target.value)} />
      </Field>
    </Sheet>
  );
}
