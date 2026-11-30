import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { useMediaQuery, usePolling } from '../../../shared/hooks';
import { addDays, formatDate, formatPhone, plural, todayISO } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { usePageRefresh, useSummary } from '../../../shared/summary';
import { Button, Chips, EmptyState, ErrorState, IconButton, Skeleton, Toolbar, cardList, itemSub, itemTitle, lineStack, useAction } from '../../../shared/ui';
import type { Booking } from '../../../shared/types';
import type { BookingDay } from './bookings.types';
import type { Station } from '../stations';
import BookingSheet from './components/BookingSheet';
import { StartSessionSheet, stationsApi } from '../stations';
import MiniCalendar from './components/MiniCalendar';
import { BookingBadge, DayBar, bookingRange } from './components/day';
import BookingDetail from './components/BookingDetail';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import * as bookingsApi from './bookings.api';


export default function BookingsPage() {
  const { can } = useAuth();
  const { refresh: refreshSummary } = useSummary();
  const [date, setDateRaw] = useState(todayISO());
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [calOpen, setCalOpen] = useState(false);
  const setDate = (v: string) => {
    setDateRaw(v);
    setMonth(v.slice(0, 7));
    setCalOpen(false);
  };
  const data = usePolling(() => bookingsApi.listBookings<BookingDay>(date), 30000, [date]);
  usePageRefresh(data.refresh);
  const [edit, setEdit] = useState<{ booking?: Booking; stationId?: number } | null>(null);
  const [detail, setDetail] = useState<Booking | null>(null);
  const [arrive, setArrive] = useState<{ booking: Booking; station: Station } | null>(null);
  const { run } = useAction();
  const manage = can('bookings.manage');
  const d = data.data;

  // Счётчик изменений: календарь перечитывает точки после новой или отменённой брони
  const [rev, setRev] = useState(0);
  const reload = () => {
    setRev((r) => r + 1);
    data.refresh();
    refreshSummary();
  };
  const startByBooking = async (b: Booking) => {
    const stations = await run(() => stationsApi.listStations<Station[]>());
    const st = stations?.find((s) => s.id === b.stationId);
    if (st) {
      setDetail(null);
      setArrive({ booking: b, station: st });
    }
  };

  const rowsOf = (stationId: number) => (d?.rows ?? []).filter((b) => b.stationId === stationId);
  const active = (d?.rows ?? []).filter((b) => b.status === 'booked');
  // Строка доски: название · шкала · «+» (если можно записывать)
  const boardRow = `grid items-center gap-3 ${manage ? 'grid-cols-[190px_minmax(0,1fr)_44px]' : 'grid-cols-[190px_minmax(0,1fr)]'}`;

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        {manage && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit({})} disabled={!d}>
            Бронь
          </Button>
        )}
      </Toolbar>

      <div className="lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-4">
      {desktop && (
        <aside className="lg:sticky lg:top-[calc(var(--header-h,64px)+12px)]">
          <Card className="px-3 py-2.5">
            <MiniCalendar value={date} onChange={setDate} month={month} onMonth={setMonth} rev={rev} />
          </Card>
          {/* Брони выбранного дня — сразу под календарём, а не под доской */}
          {d && (
            <Card className="mt-3 flex max-h-[calc(100dvh-var(--header-h,64px)-400px)] min-h-40 flex-col gap-1 overflow-y-auto px-3 py-2.5">
              <div className="flex items-center gap-1.5 pb-1 text-[13px] font-bold">
                <Icon name="calendar" size={16} /> Брони на {formatDate(`${d.date}T12:00:00`)}
              </div>
              {d.rows.length === 0 ? (
                <div className="text-[13px] text-muted-foreground">Броней нет.{manage ? ' Нажмите «+» в строке стола или «Бронь» вверху.' : ''}</div>
              ) : (
                [...d.rows]
                  .sort((x, y) => x.startsAt.localeCompare(y.startsAt))
                  .map((b) => (
                    <button
                      type="button"
                      key={b.id}
                      onClick={() => setDetail(b)}
                      className={cn('flex w-full flex-col gap-0.5 rounded-md border-b border-border px-1 py-1.5 text-left last:border-b-0 hover:bg-surface-2', b.status === 'cancelled' && 'opacity-55')}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <b className="text-[13px] tabular-nums">{bookingRange(b)}</b>
                        <BookingBadge b={b} />
                      </span>
                      <span className="truncate text-[12.5px] text-muted-foreground">
                        {b.stationName} · {b.customerName}
                        {b.customerPhone ? ` · ${formatPhone(b.customerPhone)}` : ''}
                      </span>
                    </button>
                  ))
              )}
            </Card>
          )}
        </aside>
      )}
      <div>
      <div className="flex flex-col gap-2.5">
        <Chips scroll
          options={[
            { value: todayISO(), label: 'Сегодня' },
            { value: addDays(todayISO(), 1), label: 'Завтра' },
            { value: addDays(todayISO(), 2), label: 'Послезавтра' },
          ]}
          value={date}
          onChange={setDate}
        />
        {!desktop && (
          <Collapsible open={calOpen} onOpenChange={setCalOpen} className="contents">
            <CollapsibleTrigger className="flex min-h-[var(--tap)] w-full items-center gap-2.5 rounded-md border border-border bg-card px-3.5 py-2 text-left font-semibold data-[state=open]:[&>svg:last-child]:[transform:rotate(180deg)]">
              <Icon name="calendar" size={20} />
              <span className="min-w-0 flex-1">{formatDate(`${date}T12:00:00`)}</span>
              <span className="text-[13px] font-medium text-muted-foreground">{calOpen ? 'Скрыть' : 'Календарь'}</span>
              <Icon name="chevronDown" size={16} />
            </CollapsibleTrigger>
            <CollapsibleContent asChild>
              <Card className="px-3 py-2.5">
                <MiniCalendar value={date} onChange={setDate} month={month} onMonth={setMonth} rev={rev} />
              </Card>
            </CollapsibleContent>
          </Collapsible>
        )}
        {d && (
          <div className="text-muted-foreground" style={{ fontSize: 13 }}>
            {active.length ? `Ожидается ${active.length} ${plural(active.length, "бронь", "брони", "броней")}.` : 'Броней нет.'} «Опаздывает» — через {d.graceMin} мин, «не пришёл» — через {d.noShowMin} мин от начала.
          </div>
        )}
      </div>

      {data.error && <div className="mt-3"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      {!d && !data.error && <div className="mt-3"><Skeleton lines={5} /></div>}
      {d && d.stations.length === 0 && <EmptyState icon="grid" title="Точек нет" text="Добавьте точки в Настройках — потом их можно бронировать." />}

      {d && desktop && d.stations.length > 0 && (
        <>
          <Card asChild className="mt-3 mb-0 flex flex-col gap-1.5 px-[14px] py-3"><section>
            <div className={`${boardRow} sticky top-[var(--header-h,64px)] z-2 bg-card pb-0.5 [&_.daybar]:m-0 [&_.daybar]:h-4 [&_.daybar]:bg-transparent [&_.daybar-now]:hidden [&_.daybar-tick]:top-0 [&_.daybar-tick]:text-[11px]`}>
              <span />
              <DayBar day={d} rows={[]} />
              {manage && <span />}
            </div>
            {d.stations.map((st) => (
              <div className={`${boardRow} border-t border-border pt-1.5`} key={st.id}>
                <div className="flex min-w-0 flex-col">
                  <b title={st.name} className="truncate text-[14px]">{st.name}</b>
                  <span className="text-muted-foreground text-[12px]">
                    {st.zone || 'без зоны'}
                    {(() => {
                      const n = rowsOf(st.id).filter((b) => b.status !== 'cancelled').length;
                      return n ? ` · ${n} ${plural(n, 'бронь', 'брони', 'броней')}` : '';
                    })()}
                  </span>
                </div>
                <DayBar day={d} rows={rowsOf(st.id)} onPick={setDetail} axis={false} />
                {manage && <IconButton icon="plus" label={`Бронь: ${st.name}`} onClick={() => setEdit({ stationId: st.id })} />}
              </div>
            ))}
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-2 text-[12px] text-muted-foreground [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5">
              <span><i className="size-3 rounded-[4px] bg-primary" />ждём</span>
              <span><i className="size-3 rounded-[4px] bg-money-in" />пришёл</span>
              <span><i className="size-3 rounded-[4px] bg-money-out" />опаздывает</span>
              <span><i className="size-3 rounded-[4px] border border-money-out bg-[var(--out-soft)]" />не пришёл</span>
              <span><i className="h-3.5 w-0.5 rounded-[2px] bg-money-out" />сейчас</span>
            </div>
          </section></Card>
        </>
      )}

      {d && !desktop && (
        <div className={cn(cardList, 'mt-3')}>
          {d.stations.map((s) => {
            const rows = rowsOf(s.id);
            return (
              <Card className="flex flex-col gap-2.5" key={s.id}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className={itemTitle}>{s.name}</div>
                    {s.zone && <div className={itemSub}>{s.zone}</div>}
                  </div>
                  {manage && (
                    <Button tone="ghost" size="sm" icon="plus" onClick={() => setEdit({ stationId: s.id })}>
                      Бронь
                    </Button>
                  )}
                </div>
                <DayBar day={d} rows={rows} />
                {rows.length === 0 ? (
                  <div className="text-muted-foreground" style={{ fontSize: 13 }}>
                    Свободна весь день
                  </div>
                ) : (
                  <div className={lineStack}>
                    {rows.map((b) => (
                      <button type="button" className="flex min-h-11 w-full items-center gap-2.5 border-b border-border py-1.5 text-left text-foreground last:border-b-0" key={b.id} onClick={() => setDetail(b)}>
                        <span className="tabular-nums font-bold whitespace-nowrap">{bookingRange(b)}</span>
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere] [&_small]:block [&_small]:text-[12px] [&_small]:text-muted-foreground">
                          {b.customerName}
                          {b.note && <small>{b.note}</small>}
                        </span>
                        <BookingBadge b={b} />
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      </div>
      </div>

      {detail && (
        <BookingDetail
          b={detail}
          onClose={() => setDetail(null)}
          onEdit={() => {
            setEdit({ booking: detail });
            setDetail(null);
          }}
          onArrive={() => startByBooking(detail)}
          onChanged={() => {
            setDetail(null);
            reload();
          }}
        />
      )}
      {edit && d && (
        <BookingSheet
          booking={edit.booking}
          stations={d.stations}
          daysAhead={d.daysAhead}
          defaultStationId={edit.stationId}
          defaultDate={date}
          onClose={() => setEdit(null)}
          onDone={(b) => {
            setEdit(null);
            setDate(b.startsAt ? new Date(b.startsAt).toLocaleDateString('en-CA') : date);
            reload();
          }}
        />
      )}
      {arrive && (
        <StartSessionSheet
          station={arrive.station}
          booking={arrive.booking}
          onClose={() => setArrive(null)}
          onDone={() => {
            setArrive(null);
            reload();
          }}
        />
      )}
      {!manage && d && (
        <Alert variant="info" className="mt-3">
          <Icon name="eye" size={20} />
          <span>Брони записывают кассир и администратор — здесь видно, кто и когда записал.</span>
        </Alert>
      )}
    </div>
  );
}
