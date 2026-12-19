/** @jsxImportSource solid-js */
import { createSignal } from 'solid-js';
import { EXPENSE_LABELS } from '@/shared/format';
import { Chips, Field, MoneyInput, Segmented, Sheet, SheetActions, useAction, useFormError } from '@/solid/shared/ui';
import { Input } from '@/solid/components/ui/parts.solid';
import { money } from '@/shared/validate';
import { rpc } from '@/shared/rpc';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../expenses.types';

/** Новый расход: сумма, категория, наличными или картой, комментарий. Открывается и со страницы «Расходы», и со «Смены» */
export default function ExpenseSheet(props: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = createSignal<number | null>(null);
  const [category, setCategory] = createSignal<(typeof EXPENSE_CATEGORIES)[number]>('purchase');
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const [comment, setComment] = createSignal('');
  const form = useFormError(() => [['amount', money(amount(), 'Укажите сумму расхода')]]);
  // Категории — из схемы (приз турнира записывают «Турниры», вручную его не выбирают)
  const categories = EXPENSE_CATEGORIES.map((c) => ({ value: c, label: EXPENSE_LABELS[c satisfies ExpenseCategory] }));
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.expenses.create({ amount: amount() ?? 0, category: category(), paymentMethod: method(), comment: comment().trim() }), {
      success: 'Расход записан',
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet title="Новый расход" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Добавить" onPrimary={submit} loading={pending()} />}>
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} autofocus />
      </Field>
      <Field label="Категория *" error={form.of('category')}>
        <Chips options={categories} value={category()} onChange={setCategory} />
      </Field>
      <Field label="Оплачено *" hint={method() === 'cash' ? 'Уменьшит наличные в кассе смены' : 'Уменьшит баланс по карте'} error={form.of('paymentMethod')}>
        <Segmented
          block
          value={method()}
          onChange={setMethod}
          options={[
            { value: 'cash', label: 'Наличными' },
            { value: 'card', label: 'Картой' },
          ]}
        />
      </Field>
      <Field label="Комментарий">
        <Input type="text" value={comment()} maxLength={300} placeholder="Вода, 2 упаковки" onInput={(e) => setComment(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
