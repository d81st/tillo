import { useCallback, useEffect, useMemo, useState } from 'react';
import { get, post, put } from '../../shared/api';
import { clock } from '../../shared/format';
import { useHall, useTick, zonesOf } from '../../shared/hall';
import type { Booking, BookingRules, GuestView } from '../../shared/types';
import { Button, Card, Chip, cn, Empty, Field, Input, Note, Panel, Segmented, TimeInput, useAction, useToast } from '../../shared/ui';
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

export function BookingsPage() {
  const { data, me, serverNow } = useHall();
  const tz = data?.tzOffsetMin ?? 300;
  useTick(30_000);
  const [day, setDay] = useState(() => dayStart(Date.now(), tz));
  const [list, setList] = useState<Booking[]>([]);
  const [rules, setRules] = useState<BookingRules | null>(null);
  const [open, setOpen] = useState<Booking | null>(null);
  const [creating, setCreating] = useState(false);
  const pcs = data?.pcs ?? [];
  const zones = useMemo(() => zonesOf(pcs), [pcs]);

  const load = useCallback(
    () =>
      get<{ bookings: Booking[]; rules: BookingRules }>(`/bookings?from=${day}&to=${day + DAY}`).then((r) => {
        setList(r.bookings);
        setRules(r.rules);
      }),
    [day],
  );
  useEffect(() => {
    void load().catch(() => {});
    const t = setInterval(() => void load().catch(() => {}), 10_000);
    return () => clearInterval(t);
  }, [load]);

  const now = serverNow();
  const nowPct = now >= day && now <= day + DAY ? ((now - day) / DAY) * 100 : null;
  const label = new Date(day + tz * 60_000).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const today = dayStart(now, tz);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setDay(day - DAY)} aria-label="Предыдущий день">
          ←
        </Button>
        <div className="min-w-44 text-center text-sm font-bold first-letter:uppercase">{label}</div>
        <Button size="sm" onClick={() => setDay(day + DAY)} aria-label="Следующий день">
          →
        </Button>
        {day !== today && (
          <Button size="sm" variant="ghost" onClick={() => setDay(today)}>
            Сегодня
          </Button>
        )}
        <Button variant="primary" className="ml-auto" onClick={() => setCreating(true)}>
          Новая бронь
        </Button>
      </div>

      {pcs.length === 0 ? (
        <Empty title="В зале пока нет компьютеров" text="Бронировать нечего: сначала добавьте компьютеры в настройках." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <div className="flex border-b border-border text-[11px] text-muted">
                <div className="w-24 shrink-0 px-3 py-1.5">Компьютер</div>
                <div className="relative h-7 flex-1">
                  {Array.from({ length: 12 }, (_, i) => (
                    <span key={i} className="num absolute top-1.5 -translate-x-1/2" style={{ left: `${(i * 2 * 100) / 24}%` }}>
                      {pad(i * 2)}:00
                    </span>
                  ))}
                </div>
              </div>
              {zones.map((zone) => (
                <div key={zone}>
                  {zones.length > 1 && <div className="bg-surface-2 px-3 py-1 text-[11px] font-bold tracking-wide text-muted uppercase">{zone || 'Без зоны'}</div>}
                  {pcs
                    .filter((p) => p.zone === zone)
                    .map((pc) => (
                      <div key={pc.id} className="flex items-stretch border-b border-border last:border-0">
                        <div className="w-24 shrink-0 truncate px-3 py-2 text-[13px] font-semibold">{pc.name}</div>
                        <div className="relative h-10 flex-1">
                          {Array.from({ length: 11 }, (_, i) => (
                            <span key={i} className="absolute inset-y-0 w-px bg-border/60" style={{ left: `${((i + 1) * 2 * 100) / 24}%` }} />
                          ))}
                          {list
                            .filter((b) => b.pcId === pc.id)
                            .map((b) => {
                              const left = (Math.max(b.from, day) - day) / DAY;
                              const width = (Math.min(b.to, day + DAY) - Math.max(b.from, day)) / DAY;
                              return (
                                <button
                                  key={b.id}
                                  type="button"
                                  onClick={() => setOpen(b)}
                                  title={`${b.guestName} · ${clock(b.from)}–${clock(b.to)}`}
                                  className={cn('absolute inset-y-1 overflow-hidden rounded-md px-1.5 text-left text-[11px] font-semibold whitespace-nowrap', COLOR[b.status])}
                                  style={{ left: `${left * 100}%`, width: `${Math.max(width * 100, 0.8)}%` }}
                                >
                                  {b.guestName}
                                </button>
                              );
                            })}
                          {nowPct !== null && <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-out" style={{ left: `${nowPct}%` }} />}
                        </div>
                      </div>
                    ))}
                </div>
              ))}
            </div>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap gap-3 text-[12px] text-muted">
        <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-accent/80" />ждём гостя</span>
        <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-in/40" />гость пришёл</span>
        <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-warn/30" />не пришёл</span>
        <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-surface-2" />снята</span>
      </div>

      {me.role === 'admin' && rules && <RulesCard rules={rules} onSaved={setRules} />}
      {open && <Details b={open} onClose={() => setOpen(null)} onChanged={() => void load()} />}
      {creating && <NewBooking day={day} onClose={() => setCreating(false)} onDone={() => void load()} />}
    </div>
  );
}

function Details({ b, onClose, onChanged }: { b: Booking; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const { refresh } = useHall();
  const status = { booked: 'Ждём гостя', arrived: 'Гость пришёл', cancelled: 'Снята', noshow: 'Гость не пришёл — бронь снялась' }[b.status];
  const cancel = () =>
    run(async () => {
      await post(`/bookings/${b.id}/cancel`);
      toast.ok('Бронь снята');
      onChanged();
      await refresh();
      onClose();
    });
  return (
    <Panel title={`${b.pcName} · ${b.guestName}`} subtitle={`${clock(b.from)}–${clock(b.to)} · ${status}`} onClose={onClose}>
      <div className="space-y-3">
        {b.phone && <div className="text-sm">Телефон: <span className="num font-semibold">{b.phone}</span></div>}
        {b.note && <Note>{b.note}</Note>}
        <div className="text-[12px] text-muted">Записал: {b.createdBy || '—'}</div>
        {b.status === 'booked' && (
          <>
            <Note>Гость придёт — откройте компьютер на карте зала: там кнопка «Гость пришёл — посадить». Сам войдёт со своим аккаунтом — бронь закроется сама.</Note>
            <Button variant="danger" className="w-full" busy={busy} onClick={() => void cancel()}>
              Снять бронь
            </Button>
          </>
        )}
      </div>
    </Panel>
  );
}

function NewBooking({ day, onClose, onDone }: { day: number; onClose: () => void; onDone: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const tz = data?.tzOffsetMin ?? 300;
  const pcs = data?.pcs ?? [];
  const zones = zonesOf(pcs);
  const [how, setHow] = useState<'pcs' | 'zone'>('pcs');
  const [picked, setPicked] = useState<number[]>([]);
  const [zone, setZone] = useState(zones[0] ?? '');
  const [count, setCount] = useState(2);
  const [date, setDate] = useState(dateOf(day, tz));
  const [time, setTime] = useState('20:00');
  const [hours, setHours] = useState(2);
  const [name, setName] = useState('');
  const [account, setAccount] = useState<GuestView | null>(null);
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const from = atClub(date, time, tz);
  const ok = from !== null && (name.trim() || account) && (how === 'zone' ? count >= 1 : picked.length > 0);

  const save = () =>
    run(async () => {
      const who = account ? { guestId: account.id, guestName: account.name } : { guestName: name };
      const body = { ...(how === 'pcs' ? { pcIds: picked } : { zone, count }), from, to: (from ?? 0) + hours * 3_600_000, ...who, phone: phone || account?.phone || '', note };
      const made = await post<Booking[]>('/bookings', body);
      toast.ok(made.length === 1 ? `Забронирован ${made[0].pcName}` : `Забронировано компьютеров: ${made.length}`);
      onDone();
      await refresh();
      onClose();
    });

  return (
    <Panel
      title="Новая бронь"
      subtitle="Замена тетради"
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={!ok} busy={busy} onClick={() => void save()}>
          Забронировать
        </Button>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={how}
          onChange={setHow}
          options={[
            { value: 'pcs' as const, label: 'Выбрать компьютеры' },
            { value: 'zone' as const, label: 'Зона и число' },
          ]}
        />
        {how === 'pcs' ? (
          <div className="space-y-2">
            {zones.map((z) => (
              <div key={z}>
                {zones.length > 1 && <div className="mb-1 text-[12px] font-semibold text-muted">{z || 'Без зоны'}</div>}
                <div className="flex flex-wrap gap-1.5">
                  {pcs
                    .filter((p) => p.zone === z)
                    .map((p) => (
                      <Chip key={p.id} active={picked.includes(p.id)} onClick={() => setPicked((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]))}>
                        {p.name}
                      </Chip>
                    ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Зона">
              <select className="h-11 w-full rounded-[10px] border border-border bg-surface-2 px-3 text-[15px]" value={zone} onChange={(e) => setZone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z || 'Без зоны'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Сколько компьютеров" hint="Касса возьмёт свободные">
              <Input inputMode="numeric" className="num" value={String(count)} onChange={(e) => setCount(Math.min(40, Number(e.target.value.replace(/\D/g, '')) || 0))} />
            </Field>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Field label="День">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Начало">
            <TimeInput value={time} onChange={setTime} />
          </Field>
        </div>
        <div>
          <div className="mb-1 text-[13px] font-medium text-muted">Сколько часов</div>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 6, 8].map((h) => (
              <Chip key={h} active={hours === h} onClick={() => setHours(h)}>
                {h} ч
              </Chip>
            ))}
          </div>
        </div>
        <GuestPicker name={name} onName={setName} guest={account} onGuest={setAccount} />
        <Field label="Телефон" hint="Необязательно: позвонить, если опаздывает">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={30} placeholder="+998 90 123 45 67" />
        </Field>
        <Field label="Заметка">
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Например: день рождения, турнир" />
        </Field>
      </div>
    </Panel>
  );
}

function RulesCard({ rules, onSaved }: { rules: BookingRules; onSaved: (r: BookingRules) => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [hold, setHold] = useState(String(rules.holdBeforeMin));
  const [noShow, setNoShow] = useState(String(rules.noShowMin));
  const next = { holdBeforeMin: Math.min(240, Number(hold) || 0), noShowMin: Math.min(240, Number(noShow) || 0) };
  const changed = next.holdBeforeMin !== rules.holdBeforeMin || next.noShowMin !== rules.noShowMin;
  return (
    <Card title="Правила брони" className="max-w-xl">
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Держать компьютер за, минут" hint="За сколько до начала экран показывает «Забронирован», а чужих не пускают">
            <Input inputMode="numeric" className="num" value={hold} onChange={(e) => setHold(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </Field>
          <Field label="Ждать гостя, минут" hint="Не пришёл за это время после начала — бронь снимается сама">
            <Input inputMode="numeric" className="num" value={noShow} onChange={(e) => setNoShow(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </Field>
        </div>
        <Button variant="primary" disabled={!changed} busy={busy} onClick={() => void run(async () => { onSaved(await put<BookingRules>('/booking-rules', next)); toast.ok('Правила брони сохранены'); })}>
          Сохранить
        </Button>
      </div>
    </Card>
  );
}
