/** @jsxImportSource solid-js */
import { createSignal, For, Index, Show } from 'solid-js';
import { addDays, todayISO } from '../../../shared/format';
import DatePicker from '../../../solid/shared/DatePicker.solid';
import TimePicker from '../../../solid/shared/TimePicker.solid';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, Field, IconButton, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, fieldMsg, itemMain, itemSub, itemTitle, useAction, useConfirm } from '../../../solid/shared/ui';
import type { MasterSchedule } from '../salon.types';
import * as salonApi from '../salon.api';

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const DAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

const ruDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });

/** Коротко о неделе мастера: «Пн–Пт 09:00–18:00 · Сб 10:00–16:00 · Вс выходной» */
function weekSummary(m: MasterSchedule, salon: { from: string; to: string }): string {
  if (!m.custom) return `Часы салона: ${salon.from}–${salon.to}, без выходных`;
  const parts: string[] = [];
  let i = 0;
  while (i < 7) {
    const d = m.week.find((w) => w.dow === i + 1);
    const key = d?.from ? `${d.from}–${d.to}` : 'выходной';
    let j = i;
    while (j + 1 < 7) {
      const n = m.week.find((w) => w.dow === j + 2);
      if ((n?.from ? `${n.from}–${n.to}` : 'выходной') !== key) break;
      j++;
    }
    parts.push(`${j > i ? `${DAYS[i]}–${DAYS[j]}` : DAYS[i]} ${key}`);
    i = j + 1;
  }
  return parts.join(' · ');
}

type Schedules = { salonHours: { from: string; to: string }; masters: MasterSchedule[] };

/**
 * График мастеров: рабочие дни и часы на неделю и выходные на даты (как ScheduleSheet.tsx). Живые данные (темы salon
 * и users): выходной, добавленный на другом устройстве, и новый мастер появляются в списке сами.
 */
export default function ScheduleSheet(props: { onClose: () => void; onChanged?: () => void }) {
  const { can } = useAuth();
  const manage = () => can('services.manage');
  const data = createLiveQuery({ fetch: () => salonApi.listSchedules<Schedules>(), topics: ['salon', 'users'] });
  const [open, setOpen] = createSignal<number | null>(null);
  const masters = () => data.data()?.masters ?? [];
  const current = () => masters().find((m) => m.id === open());
  const salon = () => data.data()?.salonHours ?? { from: '10:00', to: '20:00' };

  return (
    <Show
      when={current()}
      keyed
      fallback={
        <Sheet title="График мастеров" onClose={props.onClose} wide>
          <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={4} />}>
            <Show when={masters().length > 0} fallback={<EmptyState icon="users" title="Мастеров пока нет" text="Отметьте сотрудников мастерами в разделе «Сотрудники»." />}>
              <div class={cardList}>
                <For each={masters()}>
                  {(m) => (
                    <button type="button" {...cardItem({ button: true })} onClick={() => setOpen(m.id)}>
                      <div class={itemMain}>
                        <div class={itemTitle}>{m.name}</div>
                        <div class={itemSub}>{weekSummary(m, salon())}</div>
                        <Show when={m.dayOffs.length > 0}>
                          <div class="mt-1 flex flex-wrap gap-1">
                            <For each={m.dayOffs.slice(0, 3)}>
                              {(o) => (
                                <Badge tone="warning">
                                  {ruDate(o.day)}: {o.from ? `${o.from}–${o.to}` : 'выходной'}
                                </Badge>
                              )}
                            </For>
                            <Show when={m.dayOffs.length > 3}>
                              <Badge>ещё {m.dayOffs.length - 3}</Badge>
                            </Show>
                          </div>
                        </Show>
                      </div>
                      <Icon name="chevronRight" size={20} class="shrink-0 text-muted-foreground" />
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>
          <div class="mt-3 text-[13px] text-muted-foreground">По графику считается свободное время для записи. Записать вне графика можно — система переспросит.</div>
        </Sheet>
      }
    >
      {(m) => (
        <MasterScheduleSheet
          m={m}
          current={current}
          salon={salon()}
          manage={manage()}
          onBack={() => setOpen(null)}
          onClose={props.onClose}
          onSaved={async () => {
            await data.refresh();
            props.onChanged?.();
          }}
        />
      )}
    </Show>
  );
}

function MasterScheduleSheet(props: {
  /** График, каким его открыли: неделя заполняется из него один раз — живые перемены не сотрут то, что правят */
  m: MasterSchedule;
  /** Живой график мастера: выходные на даты обновляются сами */
  current: () => MasterSchedule | undefined;
  salon: { from: string; to: string };
  manage: boolean;
  onBack: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const m = props.m;
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [custom, setCustom] = createSignal(m.custom);
  const [week, setWeek] = createSignal(
    Array.from({ length: 7 }, (_, i) => {
      const d = m.week.find((w) => w.dow === i + 1);
      return m.custom ? { on: !!d?.from, from: d?.from ?? '09:00', to: d?.to ?? '18:00' } : { on: true, from: props.salon.from, to: props.salon.to >= props.salon.from ? props.salon.to : '20:00' };
    }),
  );
  const [error, setError] = createSignal('');
  const [addingOff, setAddingOff] = createSignal(false);
  const dayOffs = () => props.current()?.dayOffs ?? m.dayOffs;
  const set = (i: number, patch: Partial<ReturnType<typeof week>[number]>) => setWeek((w) => w.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  async function save() {
    setError('');
    const w = week();
    if (custom()) {
      if (!w.some((d) => d.on)) return setError('Отметьте хотя бы один рабочий день');
      const bad = w.findIndex((d) => d.on && d.to <= d.from);
      if (bad >= 0) return setError(`${DAYS_FULL[bad][0].toUpperCase()}${DAYS_FULL[bad].slice(1)}: конец рабочего дня позже начала`);
    }
    const body = { custom: custom(), week: custom() ? w.map((d, i) => ({ dow: i + 1, from: d.on ? d.from : null, to: d.on ? d.to : null })) : [] };
    const r = await run(() => salonApi.updateSchedule(m.id, body), { success: 'График сохранён' });
    if (r) {
      await props.onSaved();
      props.onBack();
    }
  }

  async function removeOff(id: number, label: string) {
    const c = await confirm({ title: `Убрать «${label}»?`, confirmText: 'Убрать' });
    if (!c.ok) return;
    const r = await run(() => salonApi.removeDayOff(id), { success: 'Убрано' });
    if (r) await props.onSaved();
  }

  return (
    <>
      <Sheet
        title={`График — ${m.name}`}
        onClose={props.onClose}
        locked={pending()}
        wide
        footer={props.manage ? <SheetActions onCancel={props.onBack} cancelText="Назад" primaryText="Сохранить" onPrimary={() => void save()} loading={pending()} /> : <SheetActions onCancel={props.onBack} cancelText="Назад" />}
      >
        <div class="flex flex-col gap-3">
          <Switch
            checked={custom()}
            onChange={setCustom}
            disabled={!props.manage}
            label="Свой график"
            description={custom() ? 'Рабочие дни и часы мастера' : `Работает в часы салона: ${props.salon.from}–${props.salon.to}, каждый день`}
          />
          <Show when={custom()}>
            <div class="flex flex-col gap-1.5">
              <Index each={week()}>
                {(d, i) => (
                  <div class="flex min-h-[52px] items-center gap-2 rounded-md border border-border px-3 py-1.5">
                    <label class="flex w-[92px] shrink-0 cursor-pointer items-center gap-2 font-semibold">
                      <input type="checkbox" class="size-5 accent-[var(--accent)]" checked={d().on} disabled={!props.manage} onChange={(e) => set(i, { on: e.currentTarget.checked })} />
                      {DAYS[i]}
                    </label>
                    <Show when={d().on} fallback={<span class="text-muted-foreground">выходной</span>}>
                      <div class="flex min-w-0 flex-1 items-center gap-1.5">
                        <div class="min-w-0 flex-1">
                          <TimePicker value={d().from} onChange={(v) => set(i, { from: v })} disabled={!props.manage} ariaLabel={`${DAYS_FULL[i]}: начало`} />
                        </div>
                        <span class="text-muted-foreground">—</span>
                        <div class="min-w-0 flex-1">
                          <TimePicker value={d().to} onChange={(v) => set(i, { to: v })} disabled={!props.manage} ariaLabel={`${DAYS_FULL[i]}: конец`} />
                        </div>
                      </div>
                    </Show>
                  </div>
                )}
              </Index>
              <Show when={props.manage}>
                <Button tone="ghost" size="sm" icon="copy" onClick={() => setWeek((w) => w.map((d, i) => (i === 0 ? d : { ...d, from: w[0].from, to: w[0].to })))}>
                  Часы понедельника — на все рабочие дни
                </Button>
              </Show>
            </div>
          </Show>
          <Show when={error()}>
            <div class={fieldMsg}>{error()}</div>
          </Show>

          <div class="mt-1 flex items-center justify-between gap-2 border-t border-border pt-3">
            <div>
              <div class="font-semibold">Выходные и особые дни</div>
              <div class="text-[13px] text-muted-foreground">Отпуск, больничный или другие часы на конкретную дату</div>
            </div>
            <Show when={props.manage}>
              <Button tone="secondary" size="sm" icon="plus" onClick={() => setAddingOff(true)}>
                Добавить
              </Button>
            </Show>
          </div>
          <Show when={dayOffs().length > 0} fallback={<div class="text-[14px] text-muted-foreground">Впереди выходных нет.</div>}>
            <div class="flex flex-col gap-1.5">
              <For each={dayOffs()}>
                {(o) => {
                  const label = `${ruDate(o.day)}: ${o.from ? `${o.from}–${o.to}` : 'выходной'}`;
                  return (
                    <div class="flex min-h-[48px] items-center gap-2 rounded-md border border-border px-3 py-1.5">
                      <div class="min-w-0 flex-1">
                        <div class="font-semibold">{ruDate(o.day)}</div>
                        <div class="text-[13px] text-muted-foreground">
                          {o.from ? `работает ${o.from}–${o.to}` : 'не работает'}
                          {o.note ? ` · ${o.note}` : ''}
                        </div>
                      </div>
                      <Show when={props.manage}>
                        <IconButton icon="trash" label={`Убрать ${label}`} onClick={() => void removeOff(o.id, label)} />
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>
      </Sheet>
      <Show when={addingOff()}>
        <DayOffSheet
          master={m}
          onClose={() => setAddingOff(false)}
          onDone={async () => {
            setAddingOff(false);
            await props.onSaved();
          }}
        />
      </Show>
    </>
  );
}

function DayOffSheet(props: { master: MasterSchedule; onClose: () => void; onDone: () => Promise<void> }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [from, setFrom] = createSignal(addDays(todayISO(), 1));
  const [to, setTo] = createSignal(addDays(todayISO(), 1));
  const [kind, setKind] = createSignal<'off' | 'hours'>('off');
  const [hFrom, setHFrom] = createSignal('10:00');
  const [hTo, setHTo] = createSignal('14:00');
  const [note, setNote] = createSignal('');
  const [error, setError] = createSignal('');

  async function submit() {
    setError('');
    if (to() < from()) return setError('Дата «по» раньше даты «с»');
    if (kind() === 'hours' && hTo() <= hFrom()) return setError('Конец позже начала');
    const r = await run(() =>
      salonApi.createDayOff<{ days: number; bookedOnThoseDays: number }>({ userId: props.master.id, day: from(), toDay: to(), from: kind() === 'hours' ? hFrom() : null, to: kind() === 'hours' ? hTo() : null, note: note().trim() }),
    );
    if (!r) return;
    if (r.bookedOnThoseDays > 0) {
      await confirm({
        title: 'На эти дни есть записи',
        message: `У мастера ${r.bookedOnThoseDays} ${r.bookedOnThoseDays === 1 ? 'запись' : 'записей'} в эти дни. Перенесите их к другому мастеру или на другой день в «Записях».`,
        confirmText: 'Понятно',
      });
    }
    await props.onDone();
  }

  return (
    <Sheet title={`Выходной — ${props.master.name}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={() => void submit()} loading={pending()} />}>
      <div class="flex flex-col gap-3">
        <div class="grid grid-cols-2 gap-2.5">
          <Field label="С">
            <DatePicker
              value={from()}
              onChange={(v) => {
                setFrom(v);
                if (to() < v) setTo(v);
              }}
              min={todayISO()}
              ariaLabel="Первый день"
            />
          </Field>
          <Field label="По">
            <DatePicker value={to()} onChange={setTo} min={from()} ariaLabel="Последний день" />
          </Field>
        </div>
        <Segmented
          block
          value={kind()}
          onChange={setKind}
          options={[
            { value: 'off', label: 'Не работает' },
            { value: 'hours', label: 'Другие часы' },
          ]}
        />
        <Show when={kind() === 'hours'}>
          <div class="grid grid-cols-2 gap-2.5">
            <Field label="Начало">
              <TimePicker value={hFrom()} onChange={setHFrom} ariaLabel="Начало" />
            </Field>
            <Field label="Конец">
              <TimePicker value={hTo()} onChange={setHTo} ariaLabel="Конец" />
            </Field>
          </div>
        </Show>
        <Field label="Причина">
          <Input type="text" value={note()} maxLength={80} placeholder="Отпуск, больничный… (необязательно)" onInput={(e) => setNote(e.currentTarget.value)} />
        </Field>
        <Show when={error()}>
          <div class={fieldMsg}>{error()}</div>
        </Show>
      </div>
    </Sheet>
  );
}
