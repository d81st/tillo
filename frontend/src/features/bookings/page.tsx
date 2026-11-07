import { useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { useMediaQuery, usePolling } from '../../shared/hooks';
import { addDays, formatDate, formatDateTime, formatDuration, formatPhone, formatTime, plural, todayISO } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, IconButton, Sheet, Skeleton, Toolbar, cardList, itemSub, itemTitle, lineStack, useAction, useConfirm, kvGrid, sectionTitle } from '../../shared/ui/index';
import type { Booking, BookingDay, BookingStatus, Station } from '../../shared/types';
import BookingSheet from './ui/BookingSheet';
import StartSessionSheet from '../stations/ui/StartSessionSheet';
import MiniCalendar from './ui/MiniCalendar';
import DataTable from '../../shared/DataTable';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

/** «19:00–21:00» или «с 19:00 · без лимита» для VIP-брони */
export function bookingRange(b: Pick<Booking, 'startsAt' | 'endsAt' | 'unlimited'>): string {
  return b.unlimited ? `${formatTime(b.startsAt)} · без лимита` : `${formatTime(b.startsAt)}–${formatTime(b.endsAt)}`;
}

export function BookingBadge({ b }: { b: Pick<Booking, 'status' | 'waiting' | 'late'> }) {
  if (b.status === 'arrived') return <Badge tone="success" icon="check">пришёл</Badge>;
  if (b.status === 'cancelled') return <Badge>отменена</Badge>;
  if (b.status === 'no_show') return <Badge tone="danger">не пришёл</Badge>;
  if (b.late) return <Badge tone="danger" icon="clock">опаздывает</Badge>;
  if (b.waiting) return <Badge tone="warning" icon="clock">ждём</Badge>;
  return <Badge tone="info" icon="calendar">ждёт</Badge>;
}

const STATUS_CLASS: Record<BookingStatus, string> = {
  booked: 'bg-primary',
  arrived: 'bg-money-in',
  cancelled: '',
  no_show: 'border border-money-out bg-[repeating-linear-gradient(45deg,var(--out-soft),var(--out-soft)_4px,transparent_4px,transparent_8px)]',
};
/** Полоса дня точки; daybar, daybar-tick, daybar-now — метки для доски, где полоса служит шкалой */
const daybar = 'daybar relative mt-3.5 h-[30px] rounded-[8px] bg-surface-2';
const daybarTick = 'daybar-tick absolute -top-3.5 [transform:translateX(-50%)] text-[10px] text-faint tabular-nums';
const daybarNow = 'daybar-now absolute -top-[3px] -bottom-[3px] w-0.5 rounded-[2px] bg-money-out';

/** Минуты от полуночи для «ЧЧ:ММ» */
function hm(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Полоса дня точки: часы работы клуба слева направо, брони — блоками.
 * Видно свободные окна, чтобы сразу предложить клиенту время. Только для глаз — нажимают строки броней ниже.
 */
function DayBar({ day, rows, onPick, axis = true }: { day: BookingDay; rows: Booking[]; onPick?: (b: Booking) => void; axis?: boolean }) {
  // Шкала общая для всех точек дня: по всем броням дня, а не только этой точки
  const midnight = new Date(`${day.date}T00:00:00`).getTime();
  let open = hm(day.openTime);
  let close = hm(day.closeTime);
  if (close <= open) close += 24 * 60; // через полночь
  // Брони вне часов работы тоже видны: полоса расширяется до них (по целым часам)
  for (const b of day.rows) {
    if (b.status === 'cancelled') continue;
    open = Math.min(open, Math.floor((new Date(b.startsAt).getTime() - midnight) / 3_600_000) * 60);
    close = Math.max(close, Math.ceil((new Date(b.endsAt).getTime() - midnight) / 3_600_000) * 60);
  }
  open = Math.max(0, open);
  const dayStart = midnight + open * 60_000;
  const len = (close - open) * 60_000;
  const pos = (t: number) => Math.min(100, Math.max(0, ((t - dayStart) / len) * 100));
  const ticks: number[] = [];
  for (let m = Math.ceil(open / 120) * 120; m <= close; m += 120) ticks.push(m);
  const now = Date.now();
  return (
    <div className={cn(daybar, !axis && 'm-0 h-[38px]')} aria-hidden={onPick ? undefined : true}>
      {!axis && ticks.map((m) => <span key={`l${m}`} className="absolute inset-y-0 w-px bg-border" style={{ left: `${((m - open) / (close - open)) * 100}%` }} />)}
      {axis && ticks.map((m) => (
        <span key={m} className={daybarTick} style={{ left: `${((m - open) / (close - open)) * 100}%` }}>
          {String(Math.floor(m / 60) % 24).padStart(2, '0')}
        </span>
      ))}
      {now > dayStart && now < dayStart + len && <span className={daybarNow} style={{ left: `${pos(now)}%` }} />}
      {rows
        .filter((b) => b.status !== 'cancelled')
        .map((b) => {
          const l = pos(new Date(b.startsAt).getTime());
          const r = pos(new Date(b.endsAt).getTime());
          // На доске блок — кнопка с именем клиента
          const board = onPick
            ? `flex cursor-pointer items-center overflow-hidden whitespace-nowrap px-2 text-[12px] font-bold transition-[filter,transform] duration-150 ease-[ease] hover:brightness-115 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-foreground ${b.status === 'no_show' ? 'text-money-out' : 'text-white'}`
            : '';
          const cls = cn('absolute top-1 bottom-1 min-w-1.5 rounded-[6px] p-0', STATUS_CLASS[b.status], b.status === 'booked' && b.late && 'bg-money-out', board);
          const style = { left: `${l}%`, width: `${Math.max(2, r - l)}%` };
          const title = `${formatTime(b.startsAt)}–${formatTime(b.endsAt)} ${b.customerName}`;
          return onPick ? (
            <button key={b.id} type="button" className={cls} style={style} title={title} aria-label={`Бронь: ${title}`} onClick={() => onPick(b)}>
              <span className="truncate">{b.customerName}</span>
            </button>
          ) : (
            <span key={b.id} className={cls} style={style} title={title} />
          );
        })}
    </div>
  );
}

function BookingDetail({
  b,
  onClose,
  onEdit,
  onArrive,
  onChanged,
}: {
  b: Booking;
  onClose: () => void;
  onEdit: () => void;
  onArrive: () => void;
  onChanged: () => void;
}) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const manage = can('bookings.manage') && b.status === 'booked';
  return (
    <Sheet title={`Бронь — ${b.stationName}`} onClose={onClose} locked={pending}>
      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <b style={{ fontSize: 18 }}>{bookingRange(b)}</b>
          <BookingBadge b={b} />
        </div>
        <div className="text-muted-foreground">
          {formatDate(b.startsAt)} · {b.unlimited ? `VIP: стол держится до ${formatTime(b.endsAt)}, оплата по факту` : formatDuration(b.minutes)}
          {b.stationZone ? ` · ${b.stationZone}` : ''}
        </div>
      </Card>
      <dl className={kvGrid}>
        <dt>Клиент</dt>
        <dd>{b.customerName}</dd>
        {b.customerPhone && (
          <>
            <dt>Телефон</dt>
            <dd>
              <a href={`tel:${b.customerPhone}`}>{formatPhone(b.customerPhone)}</a>
            </dd>
          </>
        )}
        {b.note && (
          <>
            <dt>Комментарий</dt>
            <dd>{b.note}</dd>
          </>
        )}
        <dt>Записал</dt>
        <dd>
          {b.createdBy ?? '—'} · {formatDateTime(b.createdAt)}
        </dd>
        {b.status !== 'booked' && (
          <>
            <dt>{b.status === 'arrived' ? 'Посадил' : b.status === 'cancelled' ? 'Отменил' : 'Отметил'}</dt>
            <dd>
              {b.closedBy ?? 'автоматически'}
              {b.closedAt ? ` · ${formatDateTime(b.closedAt)}` : ''}
            </dd>
          </>
        )}
        {b.cancelReason && (
          <>
            <dt>Причина</dt>
            <dd>{b.cancelReason}</dd>
          </>
        )}
      </dl>
      {manage && (
        <div className="flex flex-col gap-2.5">
          <Button tone="success" icon="play" block onClick={onArrive}>
            Клиент пришёл
          </Button>
          <div className="grid grid-cols-2 gap-2.5">
            <Button tone="secondary" icon="edit" onClick={onEdit}>
              Изменить
            </Button>
            <Button
              tone="ghost"
              icon="close"
              onClick={async () => {
                const c = await confirm({
                  title: 'Отменить бронь?',
                  message: `${b.customerName}, ${bookingRange(b)}. Отмена останется в истории клиента.`,
                  confirmText: 'Отменить бронь',
                  danger: true,
                  reason: { label: 'Причина *', required: true, placeholder: 'Клиент перенёс / передумал' },
                });
                if (!c.ok) return;
                const r = await run(() => api(`/api/bookings/${b.id}/cancel`, { method: 'POST', body: { reason: c.reason } }), { success: 'Бронь отменена' });
                if (r) onChanged();
              }}
            >
              Отменить
            </Button>
          </div>
          {b.waiting && (
            <Button
              tone="danger"
              block
              onClick={async () => {
                const c = await confirm({
                  title: 'Клиент не пришёл?',
                  message: 'Стол освободится, неявка запишется в историю клиента.',
                  confirmText: 'Не пришёл',
                  danger: true,
                });
                if (!c.ok) return;
                const r = await run(() => api(`/api/bookings/${b.id}/no-show`, { method: 'POST' }), { success: 'Отмечено: не пришёл' });
                if (r) onChanged();
              }}
            >
              Не пришёл
            </Button>
          )}
        </div>
      )}
    </Sheet>
  );
}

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
  const data = usePolling(() => api<BookingDay>(`/api/bookings?date=${date}`), 30000, [date]);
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
    const stations = await run(() => api<Station[]>('/api/stations'));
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
                    {st.zone || 'без зоны'} · {rowsOf(st.id).filter((b) => b.status !== 'cancelled').length || 'нет'} {plural(rowsOf(st.id).filter((b) => b.status !== 'cancelled').length, 'бронь', 'брони', 'броней')}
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
          <div className={sectionTitle}>
            <Icon name="calendar" size={20} /> Брони на {formatDate(`${d.date}T12:00:00`)}
          </div>
          {d.rows.length === 0 ? (
            <EmptyState icon="calendar" title="Броней на этот день нет" text={manage ? 'Нажмите «+» в строке стола или «Бронь» вверху.' : undefined} />
          ) : (
            <DataTable
              rows={[...d.rows].sort((x, y) => x.startsAt.localeCompare(y.startsAt))}
              rowKey={(b) => b.id}
              caption="Брони дня"
              onOpen={setDetail}
              rowClass={(b) => (b.status === 'cancelled' ? '[&>td]:opacity-55' : '')}
              columns={[
                { key: 't', title: 'Время', width: '170px', render: (b) => <b className="tabular-nums">{bookingRange(b)}</b> },
                { key: 's', title: 'Точка', width: '22%', render: (b) => b.stationName },
                {
                  key: 'c',
                  title: 'Клиент',
                  render: (b) => (
                    <span className="flex min-w-0 flex-col [&_small]:truncate [&_small]:text-[12px] [&_small]:text-muted-foreground">
                      {b.customerName}
                      {b.note && <small>{b.note}</small>}
                    </span>
                  ),
                },
                { key: 'p', title: 'Телефон', width: '170px', render: (b) => (b.customerPhone ? formatPhone(b.customerPhone) : <span className="text-faint">—</span>) },
                { key: 'st', title: 'Статус', align: 'right', width: '150px', render: (b) => <BookingBadge b={b} /> },
              ]}
            />
          )}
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
