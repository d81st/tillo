import { useState } from 'react';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { addDays, todayISO } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Badge, Button, EmptyState, Field, IconButton, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, fieldMsg, itemMain, itemSub, itemTitle, useAction, useConfirm } from '../../../shared/ui/index';
import type { MasterSchedule } from '../../../shared/types';
import DatePicker from '../../../shared/DatePicker';
import TimePicker from '../../../shared/TimePicker';
import { Input } from '@/components/ui/input';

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

/**
 * График мастеров: рабочие дни и часы на неделю и выходные на даты (отпуск, больничный).
 * По графику считается свободное время для записи — у кассира и у клиента в Telegram.
 */
export default function ScheduleSheet({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const { can } = useAuth();
  const manage = can('services.manage');
  const data = usePolling(() => api<{ salonHours: { from: string; to: string }; masters: MasterSchedule[] }>('/api/salon/schedules'), 0);
  const [open, setOpen] = useState<number | null>(null);
  const masters = data.data?.masters ?? [];
  const current = masters.find((m) => m.id === open);
  const salon = data.data?.salonHours ?? { from: '10:00', to: '20:00' };

  if (current) {
    return (
      <MasterScheduleSheet
        key={current.id}
        m={current}
        salon={salon}
        manage={manage}
        onBack={() => setOpen(null)}
        onClose={onClose}
        onSaved={async () => {
          await data.refresh();
          onChanged?.();
        }}
      />
    );
  }

  return (
    <Sheet title="График мастеров" onClose={onClose} wide>
      {data.loading && !data.data ? (
        <Skeleton lines={4} />
      ) : masters.length === 0 ? (
        <EmptyState icon="users" title="Мастеров пока нет" text="Отметьте сотрудников мастерами в разделе «Сотрудники»." />
      ) : (
        <div className={cardList}>
          {masters.map((m) => (
            <button key={m.id} type="button" {...cardItem({ button: true })} onClick={() => setOpen(m.id)}>
              <div className={itemMain}>
                <div className={itemTitle}>{m.name}</div>
                <div className={itemSub}>{weekSummary(m, salon)}</div>
                {m.dayOffs.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {m.dayOffs.slice(0, 3).map((o) => (
                      <Badge key={o.id} tone="warning">
                        {ruDate(o.day)}: {o.from ? `${o.from}–${o.to}` : 'выходной'}
                      </Badge>
                    ))}
                    {m.dayOffs.length > 3 && <Badge>ещё {m.dayOffs.length - 3}</Badge>}
                  </div>
                )}
              </div>
              <Icon name="chevronRight" size={20} className="shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
      <div className="mt-3 text-[13px] text-muted-foreground">
        По графику считается свободное время для записи. Записать вне графика можно — система переспросит.
      </div>
    </Sheet>
  );
}

function MasterScheduleSheet({
  m,
  salon,
  manage,
  onBack,
  onClose,
  onSaved,
}: {
  m: MasterSchedule;
  salon: { from: string; to: string };
  manage: boolean;
  onBack: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [custom, setCustom] = useState(m.custom);
  const [week, setWeek] = useState(() =>
    Array.from({ length: 7 }, (_, i) => {
      const d = m.week.find((w) => w.dow === i + 1);
      return m.custom ? { on: !!d?.from, from: d?.from ?? '09:00', to: d?.to ?? '18:00' } : { on: true, from: salon.from, to: salon.to >= salon.from ? salon.to : '20:00' };
    }),
  );
  const [error, setError] = useState('');
  const [addingOff, setAddingOff] = useState(false);
  const set = (i: number, patch: Partial<(typeof week)[number]>) => setWeek((w) => w.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  async function save() {
    setError('');
    if (custom) {
      if (!week.some((d) => d.on)) return setError('Отметьте хотя бы один рабочий день');
      const bad = week.findIndex((d) => d.on && d.to <= d.from);
      if (bad >= 0) return setError(`${DAYS_FULL[bad][0].toUpperCase()}${DAYS_FULL[bad].slice(1)}: конец рабочего дня позже начала`);
    }
    const body = { custom, week: custom ? week.map((d, i) => ({ dow: i + 1, from: d.on ? d.from : null, to: d.on ? d.to : null })) : [] };
    const r = await run(() => api(`/api/salon/schedules/${m.id}`, { method: 'PUT', body }), { success: 'График сохранён' });
    if (r) {
      await onSaved();
      onBack();
    }
  }

  async function removeOff(id: number, label: string) {
    const c = await confirm({ title: `Убрать «${label}»?`, confirmText: 'Убрать' });
    if (!c.ok) return;
    const r = await run(() => api(`/api/salon/day-offs/${id}`, { method: 'DELETE' }), { success: 'Убрано' });
    if (r) await onSaved();
  }

  return (
    <>
      <Sheet
        title={`График — ${m.name}`}
        onClose={onClose}
        locked={pending}
        wide
        footer={manage ? <SheetActions onCancel={onBack} cancelText="Назад" primaryText="Сохранить" onPrimary={save} loading={pending} /> : <SheetActions onCancel={onBack} cancelText="Назад" />}
      >
        <div className="flex flex-col gap-3">
          <Switch
            checked={custom}
            onChange={setCustom}
            disabled={!manage}
            label="Свой график"
            description={custom ? 'Рабочие дни и часы мастера' : `Работает в часы салона: ${salon.from}–${salon.to}, каждый день`}
          />
          {custom && (
            <div className="flex flex-col gap-1.5">
              {week.map((d, i) => (
                <div key={i} className="flex min-h-[52px] items-center gap-2 rounded-md border border-border px-3 py-1.5">
                  <label className="flex w-[92px] shrink-0 cursor-pointer items-center gap-2 font-semibold">
                    <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={d.on} disabled={!manage} onChange={(e) => set(i, { on: e.target.checked })} />
                    {DAYS[i]}
                  </label>
                  {d.on ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <div className="min-w-0 flex-1"><TimePicker value={d.from} onChange={(v) => set(i, { from: v })} disabled={!manage} ariaLabel={`${DAYS_FULL[i]}: начало`} /></div>
                      <span className="text-muted-foreground">—</span>
                      <div className="min-w-0 flex-1"><TimePicker value={d.to} onChange={(v) => set(i, { to: v })} disabled={!manage} ariaLabel={`${DAYS_FULL[i]}: конец`} /></div>
                    </div>
                  ) : (
                    <span className="text-muted-foreground">выходной</span>
                  )}
                </div>
              ))}
              {manage && (
                <Button
                  tone="ghost"
                  size="sm"
                  icon="copy"
                  onClick={() => setWeek((w) => w.map((d, i) => (i === 0 ? d : { ...d, from: w[0].from, to: w[0].to })))}
                >
                  Часы понедельника — на все рабочие дни
                </Button>
              )}
            </div>
          )}
          {error && <div className={fieldMsg}>{error}</div>}

          <div className="mt-1 flex items-center justify-between gap-2 border-t border-border pt-3">
            <div>
              <div className="font-semibold">Выходные и особые дни</div>
              <div className="text-[13px] text-muted-foreground">Отпуск, больничный или другие часы на конкретную дату</div>
            </div>
            {manage && (
              <Button tone="secondary" size="sm" icon="plus" onClick={() => setAddingOff(true)}>
                Добавить
              </Button>
            )}
          </div>
          {m.dayOffs.length === 0 ? (
            <div className="text-[14px] text-muted-foreground">Впереди выходных нет.</div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {m.dayOffs.map((o) => {
                const label = `${ruDate(o.day)}: ${o.from ? `${o.from}–${o.to}` : 'выходной'}`;
                return (
                  <div key={o.id} className="flex min-h-[48px] items-center gap-2 rounded-md border border-border px-3 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{ruDate(o.day)}</div>
                      <div className="text-[13px] text-muted-foreground">
                        {o.from ? `работает ${o.from}–${o.to}` : 'не работает'}
                        {o.note ? ` · ${o.note}` : ''}
                      </div>
                    </div>
                    {manage && <IconButton icon="trash" label={`Убрать ${label}`} onClick={() => removeOff(o.id, label)} />}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Sheet>
      {addingOff && <DayOffSheet master={m} onClose={() => setAddingOff(false)} onDone={async () => { setAddingOff(false); await onSaved(); }} />}
    </>
  );
}

function DayOffSheet({ master, onClose, onDone }: { master: MasterSchedule; onClose: () => void; onDone: () => Promise<void> }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [from, setFrom] = useState(addDays(todayISO(), 1));
  const [to, setTo] = useState(addDays(todayISO(), 1));
  const [kind, setKind] = useState<'off' | 'hours'>('off');
  const [hFrom, setHFrom] = useState('10:00');
  const [hTo, setHTo] = useState('14:00');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    if (to < from) return setError('Дата «по» раньше даты «с»');
    if (kind === 'hours' && hTo <= hFrom) return setError('Конец позже начала');
    const r = await run(() =>
      api<{ days: number; bookedOnThoseDays: number }>('/api/salon/day-offs', {
        method: 'POST',
        body: { userId: master.id, day: from, toDay: to, from: kind === 'hours' ? hFrom : null, to: kind === 'hours' ? hTo : null, note: note.trim() },
      }),
    );
    if (!r) return;
    if (r.bookedOnThoseDays > 0) {
      await confirm({
        title: 'На эти дни есть записи',
        message: `У мастера ${r.bookedOnThoseDays} ${r.bookedOnThoseDays === 1 ? 'запись' : 'записей'} в эти дни. Перенесите их к другому мастеру или на другой день в «Записях».`,
        confirmText: 'Понятно',
      });
    }
    await onDone();
  }

  return (
    <Sheet title={`Выходной — ${master.name}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="С">
            <DatePicker value={from} onChange={(v) => { setFrom(v); if (to < v) setTo(v); }} min={todayISO()} ariaLabel="Первый день" />
          </Field>
          <Field label="По">
            <DatePicker value={to} onChange={setTo} min={from} ariaLabel="Последний день" />
          </Field>
        </div>
        <Segmented
          block
          value={kind}
          onChange={setKind}
          options={[
            { value: 'off', label: 'Не работает' },
            { value: 'hours', label: 'Другие часы' },
          ]}
        />
        {kind === 'hours' && (
          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Начало"><TimePicker value={hFrom} onChange={setHFrom} ariaLabel="Начало" /></Field>
            <Field label="Конец"><TimePicker value={hTo} onChange={setHTo} ariaLabel="Конец" /></Field>
          </div>
        )}
        <Field label="Причина">
          <Input type="text" value={note} maxLength={80} placeholder="Отпуск, больничный… (необязательно)" onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && <div className={fieldMsg}>{error}</div>}
      </div>
    </Sheet>
  );
}
