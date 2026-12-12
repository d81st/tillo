/** @jsxImportSource solid-js */
import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { addDays, formatDate, formatPhone, plural, todayISO } from '../../../shared/format';
import type { Booking } from '../../../shared/types';
import type { Station } from '../stations/stations.types';
import * as stationsApi from '../stations/stations.api';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery, createMediaQuery, createNow } from '../../../solid/shared/hooks';
import { usePageRefresh, useSummaryRefresh } from '../../../solid/shared/summary';
import { Icon } from '../../../solid/shared/icons.solid';
import { ReactPart } from '../../../solid/shared/ReactPart.solid';
import { Alert, Card } from '../../../solid/components/ui/parts.solid';
import { Button, Chips, EmptyState, ErrorState, IconButton, Skeleton, Toolbar, cardList, itemSub, itemTitle, lineStack, useAction } from '../../../solid/shared/ui';
import type { BookingDay } from './bookings.types';
import { BOOKING_TOPICS, bookingRange, nextNoShowAt, withClock } from './bookings.time';
import { BookingBadge, DayBar } from './components/day.solid';
import BookingDetail from './components/BookingDetail.solid';
import BookingSheet from './components/BookingSheet.solid';
import MiniCalendar from './components/MiniCalendar.solid';
import * as bookingsApi from './bookings.api';

/** Окно запуска сессии — часть «Столов» (кассы): до их перевода остаётся на React и показывается через мост */
const START_SESSION = () => import('../stations/components/StartSessionSheet');

/**
 * Брони (как bookings.page.tsx): доска дня — точки и брони на шкале часов, мини-календарь с точками броней, список
 * броней дня; новая бронь, изменение, отмена, «не пришёл» и «клиент пришёл» (запуск сессии на столе).
 *
 * Живые данные (темы bookings, sessions, tournaments): бронь, записанная другим кассиром, турниром или отменённая,
 * и посадка клиента видны сразу. «Ждём» и «опаздывает» экран считает сам по часам, отметка «сейчас» движется сама;
 * в момент, когда бронь должна стать «не пришёл», день перечитывается — сервер отмечает это при чтении. Раньше
 * страница опрашивала сервер раз в 30 секунд, календарь — раз в минуту; опрос остался только запасным.
 */
export default function BookingsPage() {
  const { can } = useAuth();
  const refreshSummary = useSummaryRefresh();
  const [date, setDateRaw] = createSignal(todayISO());
  const [month, setMonth] = createSignal(todayISO().slice(0, 7));
  const desktop = createMediaQuery('(min-width: 1024px)');
  const [calOpen, setCalOpen] = createSignal(false);
  const setDate = (v: string) => {
    setDateRaw(v);
    setMonth(v.slice(0, 7));
    setCalOpen(false);
  };
  const data = createLiveQuery({ source: date, fetch: (d) => bookingsApi.listBookings<BookingDay>(d), topics: BOOKING_TOPICS, pollMs: 30000 });
  usePageRefresh(() => data.refresh());
  const now = createNow(30_000);
  const [edit, setEdit] = createSignal<{ booking?: Booking; stationId?: number } | null>(null);
  const [detail, setDetail] = createSignal<Booking | null>(null);
  const [arrive, setArrive] = createSignal<{ booking: Booking; station: Station } | null>(null);
  const { run } = useAction();
  const manage = () => can('bookings.manage');
  const d = () => data.data();

  // Брони дня с «ждём / опаздывает» на текущий момент; неизменившаяся бронь — тот же объект (строка не пересоздаётся)
  const rows = createMemo(() => {
    const day = d();
    return day ? day.rows.map((b) => withClock(b, now(), day.graceMin)) : [];
  });
  const rowsOf = (stationId: number) => rows().filter((b) => b.stationId === stationId);
  const active = () => rows().filter((b) => b.status === 'booked');
  // Открытая бронь — живая: берётся из свежих данных дня, пока она там есть
  const detailNow = () => {
    const b = detail();
    return b ? (rows().find((x) => x.id === b.id) ?? b) : null;
  };

  // Ближайшая «неявка»: в этот момент перечитать день — сервер отметит бронь «не пришёл»
  createEffect(
    on(
      () => {
        const day = d();
        return day ? nextNoShowAt(day.rows, day.noShowMin, Date.now()) : null;
      },
      (at) => {
        if (at === null) return;
        const t = setTimeout(() => void data.refresh(), Math.min(at - Date.now() + 1500, 2 ** 31 - 1));
        onCleanup(() => clearTimeout(t));
      },
    ),
  );

  const reload = () => {
    void data.refresh();
    void refreshSummary();
  };
  const startByBooking = async (b: Booking) => {
    const stations = await run(() => stationsApi.listStations<Station[]>());
    const st = stations?.find((s) => s.id === b.stationId);
    if (st) {
      setDetail(null);
      setArrive({ booking: { ...b }, station: st });
    }
  };

  // Строка доски: название · шкала · «+» (если можно записывать)
  const boardRow = () => `grid items-center gap-3 ${manage() ? 'grid-cols-[190px_minmax(0,1fr)_44px]' : 'grid-cols-[190px_minmax(0,1fr)]'}`;
  const calId = createUniqueId();

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={() => data.refresh()}>
        <Show when={manage()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit({})} disabled={!d()}>
            Бронь
          </Button>
        </Show>
      </Toolbar>

      <div class="lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-4">
        <Show when={desktop()}>
          <aside class="lg:sticky lg:top-[calc(var(--header-h,64px)+12px)]">
            <Card class="px-3 py-2.5">
              <MiniCalendar value={date()} onChange={setDate} month={month()} onMonth={setMonth} />
            </Card>
            {/* Брони выбранного дня — сразу под календарём, а не под доской */}
            <Show when={d()}>
              {(day) => (
                <Card class="mt-3 flex max-h-[calc(100dvh-var(--header-h,64px)-400px)] min-h-40 flex-col gap-1 overflow-y-auto px-3 py-2.5">
                  <div class="flex items-center gap-1.5 pb-1 text-[13px] font-bold">
                    <Icon name="calendar" size={16} /> Брони на {formatDate(`${day().date}T12:00:00`)}
                  </div>
                  <Show
                    when={rows().length > 0}
                    fallback={<div class="text-[13px] text-muted-foreground">Броней нет.{manage() ? ' Нажмите «+» в строке стола или «Бронь» вверху.' : ''}</div>}
                  >
                    <For each={[...rows()].sort((x, y) => x.startsAt.localeCompare(y.startsAt))}>
                      {(b) => (
                        <button
                          type="button"
                          onClick={() => setDetail(b)}
                          class={cn('flex w-full flex-col gap-0.5 rounded-md border-b border-border px-1 py-1.5 text-left last:border-b-0 hover:bg-surface-2', b.status === 'cancelled' && 'opacity-55')}
                        >
                          <span class="flex items-center justify-between gap-2">
                            <b class="text-[13px] tabular-nums">{bookingRange(b)}</b>
                            <BookingBadge b={b} />
                          </span>
                          <span class="truncate text-[12.5px] text-muted-foreground">
                            {b.stationName} · {b.customerName}
                            {b.customerPhone ? ` · ${formatPhone(b.customerPhone)}` : ''}
                          </span>
                        </button>
                      )}
                    </For>
                  </Show>
                </Card>
              )}
            </Show>
          </aside>
        </Show>
        <div>
          <div class="flex flex-col gap-2.5">
            <Chips
              scroll
              options={[
                { value: todayISO(), label: 'Сегодня' },
                { value: addDays(todayISO(), 1), label: 'Завтра' },
                { value: addDays(todayISO(), 2), label: 'Послезавтра' },
              ]}
              value={date()}
              onChange={setDate}
            />
            <Show when={!desktop()}>
              {/* Как Radix Collapsible: кнопка с aria-expanded, календарь — только раскрытый */}
              <div data-state={calOpen() ? 'open' : 'closed'} class="contents">
                <button
                  type="button"
                  aria-controls={calId}
                  aria-expanded={calOpen()}
                  data-state={calOpen() ? 'open' : 'closed'}
                  class="flex min-h-[var(--tap)] w-full items-center gap-2.5 rounded-md border border-border bg-card px-3.5 py-2 text-left font-semibold data-[state=open]:[&>svg:last-child]:[transform:rotate(180deg)]"
                  onClick={() => setCalOpen(!calOpen())}
                >
                  <Icon name="calendar" size={20} />
                  <span class="min-w-0 flex-1">{formatDate(`${date()}T12:00:00`)}</span>
                  <span class="text-[13px] font-medium text-muted-foreground">{calOpen() ? 'Скрыть' : 'Календарь'}</span>
                  <Icon name="chevronDown" size={16} />
                </button>
                <Show when={calOpen()}>
                  <Card data-state="open" id={calId} class="px-3 py-2.5">
                    <MiniCalendar value={date()} onChange={setDate} month={month()} onMonth={setMonth} />
                  </Card>
                </Show>
              </div>
            </Show>
            <Show when={d()}>
              {(day) => (
                <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                  {active().length ? `Ожидается ${active().length} ${plural(active().length, 'бронь', 'брони', 'броней')}.` : 'Броней нет.'} «Опаздывает» — через {day().graceMin} мин, «не пришёл» —
                  через {day().noShowMin} мин от начала.
                </div>
              )}
            </Show>
          </div>

          <Show when={data.error()}>
            <div class="mt-3">
              <ErrorState message={data.error()} onRetry={() => void data.refresh()} />
            </div>
          </Show>
          <Show when={!d() && !data.error()}>
            <div class="mt-3">
              <Skeleton lines={5} />
            </div>
          </Show>
          <Show when={d() && d()!.stations.length === 0}>
            <EmptyState icon="grid" title="Точек нет" text="Добавьте точки в Настройках — потом их можно бронировать." />
          </Show>

          <Show when={d() && desktop() && d()!.stations.length > 0}>
            <Card as="section" class="mt-3 mb-0 flex flex-col gap-1.5 px-[14px] py-3">
              <div
                class={`${boardRow()} sticky top-[var(--header-h,64px)] z-2 bg-card pb-0.5 [&_.daybar]:m-0 [&_.daybar]:h-4 [&_.daybar]:bg-transparent [&_.daybar-now]:hidden [&_.daybar-tick]:top-0 [&_.daybar-tick]:text-[11px]`}
              >
                <span />
                <DayBar day={d()!} rows={[]} now={now()} />
                <Show when={manage()}>
                  <span />
                </Show>
              </div>
              <For each={d()!.stations}>
                {(st) => {
                  const n = () => rowsOf(st.id).filter((b) => b.status !== 'cancelled').length;
                  return (
                    <div class={`${boardRow()} border-t border-border pt-1.5`}>
                      <div class="flex min-w-0 flex-col">
                        <b title={st.name} class="truncate text-[14px]">
                          {st.name}
                        </b>
                        <span class="text-muted-foreground text-[12px]">
                          {st.zone || 'без зоны'}
                          {n() ? ` · ${n()} ${plural(n(), 'бронь', 'брони', 'броней')}` : ''}
                        </span>
                      </div>
                      <DayBar day={d()!} rows={rowsOf(st.id)} now={now()} onPick={setDetail} axis={false} />
                      <Show when={manage()}>
                        <IconButton icon="plus" label={`Бронь: ${st.name}`} onClick={() => setEdit({ stationId: st.id })} />
                      </Show>
                    </div>
                  );
                }}
              </For>
              <div class="flex flex-wrap gap-x-4 gap-y-1.5 pt-2 text-[12px] text-muted-foreground [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5">
                <span>
                  <i class="size-3 rounded-[4px] bg-primary" />
                  ждём
                </span>
                <span>
                  <i class="size-3 rounded-[4px] bg-money-in" />
                  пришёл
                </span>
                <span>
                  <i class="size-3 rounded-[4px] bg-money-out" />
                  опаздывает
                </span>
                <span>
                  <i class="size-3 rounded-[4px] border border-money-out bg-[var(--out-soft)]" />
                  не пришёл
                </span>
                <span>
                  <i class="h-3.5 w-0.5 rounded-[2px] bg-money-out" />
                  сейчас
                </span>
              </div>
            </Card>
          </Show>

          <Show when={d() && !desktop()}>
            <div class={cn(cardList, 'mt-3')}>
              <For each={d()!.stations}>
                {(s) => (
                  <Card class="flex flex-col gap-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <div>
                        <div class={itemTitle}>{s.name}</div>
                        <Show when={s.zone}>
                          <div class={itemSub}>{s.zone}</div>
                        </Show>
                      </div>
                      <Show when={manage()}>
                        <Button tone="ghost" size="sm" icon="plus" onClick={() => setEdit({ stationId: s.id })}>
                          Бронь
                        </Button>
                      </Show>
                    </div>
                    <DayBar day={d()!} rows={rowsOf(s.id)} now={now()} />
                    <Show
                      when={rowsOf(s.id).length > 0}
                      fallback={
                        <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                          Свободна весь день
                        </div>
                      }
                    >
                      <div class={lineStack}>
                        <For each={rowsOf(s.id)}>
                          {(b) => (
                            <button type="button" class="flex min-h-11 w-full items-center gap-2.5 border-b border-border py-1.5 text-left text-foreground last:border-b-0" onClick={() => setDetail(b)}>
                              <span class="tabular-nums font-bold whitespace-nowrap">{bookingRange(b)}</span>
                              <span class="min-w-0 flex-1 [overflow-wrap:anywhere] [&_small]:block [&_small]:text-[12px] [&_small]:text-muted-foreground">
                                {b.customerName}
                                <Show when={b.note}>
                                  <small>{b.note}</small>
                                </Show>
                              </span>
                              <BookingBadge b={b} />
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </Card>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>

      <Show when={detailNow()}>
        {(b) => (
          <BookingDetail
            b={b()}
            onClose={() => setDetail(null)}
            onEdit={() => {
              setEdit({ booking: { ...b() } });
              setDetail(null);
            }}
            onArrive={() => void startByBooking(b())}
            onChanged={() => {
              setDetail(null);
              reload();
            }}
          />
        )}
      </Show>
      <Show when={edit() && d()}>
        <BookingSheet
          booking={edit()!.booking}
          stations={d()!.stations}
          daysAhead={d()!.daysAhead}
          defaultStationId={edit()!.stationId}
          defaultDate={date()}
          onClose={() => setEdit(null)}
          onDone={(b) => {
            setEdit(null);
            setDate(b.startsAt ? new Date(b.startsAt).toLocaleDateString('en-CA') : date());
            reload();
          }}
        />
      </Show>
      <Show when={arrive()}>
        {(a) => (
          <ReactPart
            load={START_SESSION}
            props={{
              station: a().station,
              booking: a().booking,
              onClose: () => setArrive(null),
              onDone: () => {
                setArrive(null);
                reload();
              },
            }}
          />
        )}
      </Show>
      <Show when={!manage() && d()}>
        <Alert variant="info" class="mt-3">
          <Icon name="eye" size={20} />
          <span>Брони записывают кассир и администратор — здесь видно, кто и когда записал.</span>
        </Alert>
      </Show>
    </div>
  );
}
