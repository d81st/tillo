import { createEffect, createMemo, createSignal, For, Index, on, onCleanup, Show } from 'solid-js';
import { get, post, put } from '../../shared/api';
import { clock } from '../../shared/format';
import { useHall, useTick, zonesOf } from '../../shared/hall';
import type { Booking, BookingRules, GuestView } from '../../shared/types';
import { Button, Card, Chip, cn, Empty, Field, Input, Note, Panel, Segmented, Select, TimeInput, useAction, useToast } from '../../shared/ui';
import { GuestPicker } from '../guests/GuestPicker';

/**
 * Брони компьютеров: календарь на день (компьютеры по строкам, часы по столбцам). Бронь держит свободный компьютер: за полчаса
 * до начала его экран показывает «Забронирован», чужих гостей касса не пускает; не пришёл вовремя — бронь снимается сама.
 */

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

/** Начало суток клуба для момента ms */
const dayStart = (ms: number, tz: number) => Math.floor((ms + tz * 60_000) / DAY) * DAY - tz * 60_000;
/** 2026-12-07 */
const dateOf = (ms: number, tz: number) => new Date(ms + tz * 60_000).toISOString().slice(0, 10);
/** «2026-12-07» и «20:30» по часам клуба → мс */
const atClub = (date: string, time: string, tz: number): number | null => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!d || !t || Number(t[1]) > 23 || Number(t[2]) > 59) return null;
  return Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2])) - tz * 60_000;
};

const COLOR: Record<Booking['status'], string> = {
  booked: 'bg-accent/80 text-white',
  arrived: 'bg-in/40 text-foreground',
  cancelled: 'bg-surface-2 text-faint line-through',
  noshow: 'bg-warn/30 text-muted line-through',
};

const HOUR_MARKS = Array.from({ length: 12 }, (_, i) => i * 2);
const HOUR_LINES = Array.from({ length: 11 }, (_, i) => (i + 1) * 2);

export function BookingsPage() {
  const { data, me, serverNow } = useHall();
  const tz = () => data()?.tzOffsetMin ?? 300;
  const tick = useTick(30_000);
  const [day, setDay] = createSignal(dayStart(Date.now(), tz()));
  const [list, setList] = createSignal<Booking[]>([]);
  const [rules, setRules] = createSignal<BookingRules | null>(null);
  const [open, setOpen] = createSignal<Booking | null>(null);
  const [creating, setCreating] = createSignal(false);
  const pcs = () => data()?.pcs ?? [];
  const zones = createMemo(() => zonesOf(pcs()), undefined, { equals: (a, b) => a.length === b.length && a.every((z, i) => z === b[i]) });

  const load = () =>
    get<{ bookings: Booking[]; rules: BookingRules }>(`/bookings?from=${day()}&to=${day() + DAY}`).then((r) => {
      setList(r.bookings);
      setRules(r.rules);
    });
  createEffect(
    on(day, () => {
      void load().catch(() => {});
      const t = setInterval(() => void load().catch(() => {}), 10_000);
      onCleanup(() => clearInterval(t));
    }),
  );

  const now = () => {
    tick();
    return serverNow();
  };
  const nowPct = () => (now() >= day() && now() <= day() + DAY ? ((now() - day()) / DAY) * 100 : null);
  const label = () => new Date(day() + tz() * 60_000).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const today = () => dayStart(now(), tz());

  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setDay(day() - DAY)} aria-label="Предыдущий день">
          ←
        </Button>
        <div class="min-w-44 text-center text-sm font-bold first-letter:uppercase">{label()}</div>
        <Button size="sm" onClick={() => setDay(day() + DAY)} aria-label="Следующий день">
          →
        </Button>
        <Show when={day() !== today()}>
          <Button size="sm" variant="ghost" onClick={() => setDay(today())}>
            Сегодня
          </Button>
        </Show>
        <Button variant="primary" class="ml-auto" onClick={() => setCreating(true)}>
          Новая бронь
        </Button>
      </div>

      <Show when={pcs().length > 0} fallback={<Empty title="В зале пока нет компьютеров" text="Бронировать нечего: сначала добавьте компьютеры в настройках." />}>
        <Card>
          <div class="overflow-x-auto">
            <div class="min-w-[760px]">
              <div class="flex border-b border-border text-[11px] text-muted">
                <div class="w-24 shrink-0 px-3 py-1.5">Компьютер</div>
                <div class="relative h-7 flex-1">
                  <For each={HOUR_MARKS}>
                    {(h) => (
                      <span class="num absolute top-1.5 -translate-x-1/2" style={{ left: `${(h * 100) / 24}%` }}>
                        {pad(h)}:00
                      </span>
                    )}
                  </For>
                </div>
              </div>
              <For each={zones()}>
                {(zone) => (
                  <div>
                    <Show when={zones().length > 1}>
                      <div class="bg-surface-2 px-3 py-1 text-[11px] font-bold tracking-wide text-muted uppercase">{zone || 'Без зоны'}</div>
                    </Show>
                    <For each={pcs().filter((p) => p.zone === zone)}>
                      {(pc) => (
                        <div class="flex items-stretch border-b border-border last:border-0">
                          <div class="w-24 shrink-0 truncate px-3 py-2 text-[13px] font-semibold">{pc.name}</div>
                          <div class="relative h-10 flex-1">
                            <For each={HOUR_LINES}>{(h) => <span class="absolute inset-y-0 w-px bg-border/60" style={{ left: `${(h * 100) / 24}%` }} />}</For>
                            <For each={list().filter((b) => b.pcId === pc.id)}>
                              {(b) => {
                                const left = () => (Math.max(b.from, day()) - day()) / DAY;
                                const width = () => (Math.min(b.to, day() + DAY) - Math.max(b.from, day())) / DAY;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => setOpen(b)}
                                    title={`${b.guestName} · ${clock(b.from)}–${clock(b.to)}`}
                                    class={cn('absolute inset-y-1 overflow-hidden rounded-md px-1.5 text-left text-[11px] font-semibold whitespace-nowrap', COLOR[b.status])}
                                    style={{ left: `${left() * 100}%`, width: `${Math.max(width() * 100, 0.8)}%` }}
                                  >
                                    {b.guestName}
                                  </button>
                                );
                              }}
                            </For>
                            <Show when={nowPct() !== null}>
                              <span class="pointer-events-none absolute inset-y-0 w-0.5 bg-out" style={{ left: `${nowPct()}%` }} />
                            </Show>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Card>
      </Show>

      <div class="flex flex-wrap gap-3 text-[12px] text-muted">
        <span class="flex items-center gap-1.5">
          <span class="size-3 rounded bg-accent/80" />
          ждём гостя
        </span>
        <span class="flex items-center gap-1.5">
          <span class="size-3 rounded bg-in/40" />
          гость пришёл
        </span>
        <span class="flex items-center gap-1.5">
          <span class="size-3 rounded bg-warn/30" />
          не пришёл
        </span>
        <span class="flex items-center gap-1.5">
          <span class="size-3 rounded bg-surface-2" />
          снята
        </span>
      </div>

      <Show when={me.role === 'admin' && rules()}>{(r) => <RulesCard rules={r()} onSaved={setRules} />}</Show>
      <Show when={open()}>{(b) => <Details b={b()} onClose={() => setOpen(null)} onChanged={() => void load()} />}</Show>
      <Show when={creating()}>
        <NewBooking day={day()} onClose={() => setCreating(false)} onDone={() => void load()} />
      </Show>
    </div>
  );
}

function Details(props: { b: Booking; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const { refresh } = useHall();
  const b = () => props.b;
  const status = () => ({ booked: 'Ждём гостя', arrived: 'Гость пришёл', cancelled: 'Снята', noshow: 'Гость не пришёл — бронь снялась' })[b().status];
  const cancel = () =>
    run(async () => {
      await post(`/bookings/${b().id}/cancel`);
      toast.ok('Бронь снята');
      props.onChanged();
      await refresh();
      props.onClose();
    });
  return (
    <Panel title={`${b().pcName} · ${b().guestName}`} subtitle={`${clock(b().from)}–${clock(b().to)} · ${status()}`} onClose={props.onClose}>
      <div class="space-y-3">
        <Show when={b().phone}>
          <div class="text-sm">
            Телефон: <span class="num font-semibold">{b().phone}</span>
          </div>
        </Show>
        <Show when={b().note}>
          <Note>{b().note}</Note>
        </Show>
        <div class="text-[12px] text-muted">Записал: {b().createdBy || '—'}</div>
        <Show when={b().status === 'booked'}>
          <Note>Гость придёт — откройте компьютер на карте зала: там кнопка «Гость пришёл — посадить». Сам войдёт со своим аккаунтом — бронь закроется сама.</Note>
          <Button variant="danger" class="w-full" busy={busy()} onClick={() => void cancel()}>
            Снять бронь
          </Button>
        </Show>
      </div>
    </Panel>
  );
}

function NewBooking(props: { day: number; onClose: () => void; onDone: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const tz = () => data()?.tzOffsetMin ?? 300;
  const pcs = () => data()?.pcs ?? [];
  const zones = createMemo(() => zonesOf(pcs()));
  const [how, setHow] = createSignal<'pcs' | 'zone'>('pcs');
  const [picked, setPicked] = createSignal<number[]>([]);
  const [zone, setZone] = createSignal(zones()[0] ?? '');
  const [count, setCount] = createSignal(2);
  const [date, setDate] = createSignal(dateOf(props.day, tz()));
  const [time, setTime] = createSignal('20:00');
  const [hours, setHours] = createSignal(2);
  const [name, setName] = createSignal('');
  const [account, setAccount] = createSignal<GuestView | null>(null);
  const [phone, setPhone] = createSignal('');
  const [note, setNote] = createSignal('');
  const from = () => atClub(date(), time(), tz());
  const ok = () => from() !== null && (name().trim() || account()) && (how() === 'zone' ? count() >= 1 : picked().length > 0);

  const save = () =>
    run(async () => {
      const acc = account();
      const who = acc ? { guestId: acc.id, guestName: acc.name } : { guestName: name() };
      const start = from() ?? 0;
      const body = { ...(how() === 'pcs' ? { pcIds: picked() } : { zone: zone(), count: count() }), from: start, to: start + hours() * 3_600_000, ...who, phone: phone() || acc?.phone || '', note: note() };
      const made = await post<Booking[]>('/bookings', body);
      toast.ok(made.length === 1 ? `Забронирован ${made[0].pcName}` : `Забронировано компьютеров: ${made.length}`);
      props.onDone();
      await refresh();
      props.onClose();
    });

  return (
    <Panel
      title="Новая бронь"
      subtitle="Замена тетради"
      onClose={props.onClose}
      footer={
        <Button variant="primary" size="lg" class="w-full" disabled={!ok()} busy={busy()} onClick={() => void save()}>
          Забронировать
        </Button>
      }
    >
      <div class="space-y-4">
        <Segmented
          value={how()}
          onChange={setHow}
          options={[
            { value: 'pcs' as const, label: 'Выбрать компьютеры' },
            { value: 'zone' as const, label: 'Зона и число' },
          ]}
        />
        <Show
          when={how() === 'pcs'}
          fallback={
            <div class="grid grid-cols-2 gap-2">
              <Field label="Зона">
                <Select value={zone()} onValue={setZone}>
                  <For each={zones()}>{(z) => <option value={z}>{z || 'Без зоны'}</option>}</For>
                </Select>
              </Field>
              <Field label="Сколько компьютеров" hint="Касса возьмёт свободные">
                <Input inputMode="numeric" class="num" value={String(count())} onValue={(v) => setCount(Math.min(40, Number(v.replace(/\D/g, '')) || 0))} />
              </Field>
            </div>
          }
        >
          <div class="space-y-2">
            <For each={zones()}>
              {(z) => (
                <div>
                  <Show when={zones().length > 1}>
                    <div class="mb-1 text-[12px] font-semibold text-muted">{z || 'Без зоны'}</div>
                  </Show>
                  <div class="flex flex-wrap gap-1.5">
                    <For each={pcs().filter((p) => p.zone === z)}>
                      {(p) => (
                        <Chip active={picked().includes(p.id)} onClick={() => setPicked((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]))}>
                          {p.name}
                        </Chip>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
        <div class="grid grid-cols-2 gap-2">
          <Field label="День">
            <Input type="date" value={date()} onValue={setDate} />
          </Field>
          <Field label="Начало">
            <TimeInput value={time()} onChange={setTime} />
          </Field>
        </div>
        <div>
          <div class="mb-1 text-[13px] font-medium text-muted">Сколько часов</div>
          <div class="flex flex-wrap gap-1.5">
            <Index each={[1, 2, 3, 4, 6, 8]}>
              {(h) => (
                <Chip active={hours() === h()} onClick={() => setHours(h())}>
                  {h()} ч
                </Chip>
              )}
            </Index>
          </div>
        </div>
        <GuestPicker name={name()} onName={setName} guest={account()} onGuest={setAccount} />
        <Field label="Телефон" hint="Необязательно: позвонить, если опаздывает">
          <Input value={phone()} onValue={setPhone} inputMode="tel" maxLength={30} placeholder="+998 90 123 45 67" />
        </Field>
        <Field label="Заметка">
          <Input value={note()} onValue={setNote} maxLength={200} placeholder="Например: день рождения, турнир" />
        </Field>
      </div>
    </Panel>
  );
}

function RulesCard(props: { rules: BookingRules; onSaved: (r: BookingRules) => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [hold, setHold] = createSignal(String(props.rules.holdBeforeMin));
  const [noShow, setNoShow] = createSignal(String(props.rules.noShowMin));
  const next = () => ({ holdBeforeMin: Math.min(240, Number(hold()) || 0), noShowMin: Math.min(240, Number(noShow()) || 0) });
  const changed = () => next().holdBeforeMin !== props.rules.holdBeforeMin || next().noShowMin !== props.rules.noShowMin;
  return (
    <Card title="Правила брони" class="max-w-xl">
      <div class="space-y-3 p-4">
        <div class="grid grid-cols-2 gap-3">
          <Field label="Держать компьютер за, минут" hint="За сколько до начала экран показывает «Забронирован», а чужих не пускают">
            <Input inputMode="numeric" class="num" value={hold()} onValue={(v) => setHold(v.replace(/\D/g, '').slice(0, 3))} />
          </Field>
          <Field label="Ждать гостя, минут" hint="Не пришёл за это время после начала — бронь снимается сама">
            <Input inputMode="numeric" class="num" value={noShow()} onValue={(v) => setNoShow(v.replace(/\D/g, '').slice(0, 3))} />
          </Field>
        </div>
        <Button
          variant="primary"
          disabled={!changed()}
          busy={busy()}
          onClick={() =>
            void run(async () => {
              props.onSaved(await put<BookingRules>('/booking-rules', next()));
              toast.ok('Правила брони сохранены');
            })
          }
        >
          Сохранить
        </Button>
      </div>
    </Card>
  );
}
