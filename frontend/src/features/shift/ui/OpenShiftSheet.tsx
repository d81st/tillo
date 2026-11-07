import { useState } from 'react';
import { api } from '../../../shared/api';
import { usePolling } from '../../../shared/hooks';
import type { Handover } from '../../../shared/types';
import { Checklist, HandoverNote } from './ShiftHandover';
import { Field, MoneyInput, Sheet, SheetActions, useAction, useFormError } from '../../../shared/ui/index';
import { money } from '../../../shared/validate';
import { Input } from '@/components/ui/input';

export default function OpenShiftSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [cash, setCash] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const handover = usePolling(() => api<Handover>('/api/shifts/handover'), 0);
  const [done, setDone] = useState<string[]>([]);
  const form = useFormError([['cashStart', money(cash, 'Пересчитайте кассу и укажите сумму — можно 0', 0)]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => api('/api/shifts/open', { method: 'POST', body: { cashStart: cash ?? 0, note: note.trim(), checklist: done } }), {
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
      {handover.data?.note && <HandoverNote note={handover.data.note} />}
      <Field label="Наличные в кассе на начало *" hint="Пересчитайте кассу перед началом смены" error={form.of('cashStart')}>
        <MoneyInput value={cash} onChange={setCash} autoFocus />
      </Field>
      <Checklist title="Перед началом смены" items={handover.data?.checklistOpen ?? []} done={done} onChange={setDone} />
      <Field label="Комментарий">
        <Input type="text" value={note} maxLength={300} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
