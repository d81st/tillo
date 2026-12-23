import { createSignal, Show } from 'solid-js';
import { formatUZS } from '@/shared/format';
import { money } from '@/shared/validate';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Input } from '@/solid/components/ui/parts.solid';
import { Button, Field, MoneyInput, Sheet, SheetActions, useAction, useFormError } from '@/solid/shared/ui';
import { Checklist, HandoverNote } from './ShiftHandover.solid';
import { rpc } from '@/shared/rpc';

/** Записка прошлой смены и чек-листы: сдали смену или поменяли чек-лист в настройках — видно сразу */
export const HANDOVER_TOPICS = ['shifts', 'settings'];

/** Открыть смену (как OpenShiftSheet.tsx): наличные на начало, записка прошлой смены, чек-лист открытия */
export default function OpenShiftSheet(props: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [cash, setCash] = createSignal<number | null>(null);
  const [note, setNote] = createSignal('');
  // Без общего кэша: смену только что сдали на этом же экране — в кэше ещё то, что было до сдачи
  const handover = createLiveQuery({ fetch: () => rpc.shifts.handover(), topics: HANDOVER_TOPICS });
  const [done, setDone] = createSignal<string[]>([]);
  const form = useFormError(() => [['cashStart', money(cash(), 'Пересчитайте кассу и укажите сумму — можно 0', 0)]]);
  const gap = () => (cash() === null || handover.data()?.cashLeft == null ? 0 : cash()! - handover.data()!.cashLeft!);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.shifts.open({ cashStart: cash() ?? 0, note: note().trim(), checklist: done() }), {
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
      {/* Сумма не подставляется сама: иначе кассу никто не пересчитает */}
      <Show when={handover.data()?.cashLeft != null}>
        <div class="flex flex-wrap items-center justify-between gap-2 text-[14px]">
          <span class="text-muted-foreground">
            Прошлая смена оставила <b class="text-foreground tabular-nums">{formatUZS(handover.data()!.cashLeft!)}</b>
            <Show when={gap() !== 0}>
              {' · '}
              <b class={gap() < 0 ? 'text-money-out' : 'text-money-in'}>
                {gap() < 0 ? 'сейчас меньше на ' : 'сейчас больше на '}
                {formatUZS(Math.abs(gap()))}
              </b>
            </Show>
          </span>
          <Show when={cash() === null}>
            <Button tone="ghost" size="sm" icon="check" onClick={() => setCash(handover.data()!.cashLeft)}>
              Сходится
            </Button>
          </Show>
        </div>
      </Show>
      <Checklist title="Перед началом смены" items={handover.data()?.checklistOpen ?? []} done={done()} onChange={setDone} />
      <Field label="Комментарий">
        <Input type="text" value={note()} maxLength={300} placeholder="Необязательно" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
