/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { money } from '../../../shared/validate';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Field, MoneyInput, Sheet, SheetActions, useAction, useFormError } from '../../../solid/shared/ui';
import type { Handover } from '../shift.types';
import { Checklist, HandoverNote } from './ShiftHandover.solid';
import * as shiftApi from '../shift.api';

/** Записка прошлой смены и чек-листы: сдали смену или поменяли чек-лист в настройках — видно сразу */
export const HANDOVER_TOPICS = ['shifts', 'settings'];

/** Открыть смену (как OpenShiftSheet.tsx): наличные на начало, записка прошлой смены, чек-лист открытия */
export default function OpenShiftSheet(props: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [cash, setCash] = createSignal<number | null>(null);
  const [note, setNote] = createSignal('');
  const handover = createLiveQuery({ fetch: () => shiftApi.getHandover<Handover>(), topics: HANDOVER_TOPICS });
  const [done, setDone] = createSignal<string[]>([]);
  const form = useFormError(() => [['cashStart', money(cash(), 'Пересчитайте кассу и укажите сумму — можно 0', 0)]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => shiftApi.openShift({ cashStart: cash() ?? 0, note: note().trim(), checklist: done() }), {
      success: 'Смена открыта',
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title="Открыть смену"
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Открыть смену" tone="success" onPrimary={submit} loading={pending()} />}
    >
      <Show when={handover.data()?.note}>{(n) => <HandoverNote note={n()} />}</Show>
      <Field label="Наличные в кассе на начало *" hint="Пересчитайте кассу перед началом смены" error={form.of('cashStart')}>
        <MoneyInput value={cash()} onChange={setCash} autofocus />
      </Field>
      <Checklist title="Перед началом смены" items={handover.data()?.checklistOpen ?? []} done={done()} onChange={setDone} />
      <Field label="Комментарий">
        <Input type="text" value={note()} maxLength={300} placeholder="Необязательно" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
