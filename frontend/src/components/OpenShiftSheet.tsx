import { useState } from 'react';
import { api } from '../shared/api';
import { Field, MoneyInput, Sheet, SheetActions, useAction, useFormError } from '../shared/ui';
import { money } from '../shared/validate';

export default function OpenShiftSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [cash, setCash] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const form = useFormError([['cashStart', money(cash, 'Пересчитайте кассу и укажите сумму — можно 0', 0)]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => api('/api/shifts/open', { method: 'POST', body: { cashStart: cash ?? 0, note: note.trim() } }), {
      success: 'Смена открыта',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet
      title="Открыть смену"
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText="Открыть смену" tone="success" onPrimary={submit} loading={pending} />}
    >
      <Field label="Наличные в кассе на начало *" hint="Пересчитайте кассу перед началом смены" error={form.of('cashStart')}>
        <MoneyInput value={cash} onChange={setCash} autoFocus />
      </Field>
      <Field label="Комментарий">
        <input type="text" value={note} maxLength={300} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
