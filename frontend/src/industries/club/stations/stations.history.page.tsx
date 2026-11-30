import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth';
import { useDebounced, useMediaQuery } from '../../../shared/hooks';
import { addDays, formatDateTime, formatDuration, formatTime, formatUZS, methodLabel, plural, todayISO } from '../../../shared/format';
import { usePageRefresh } from '../../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Field, SearchBox, Segmented, Sheet, Skeleton, Switch, Toolbar, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, kvGrid, sheetActions } from '../../../shared/ui';
import type { SessionRow, Station } from './stations.types';
import { period } from '../../../shared/validate';
import DataTable from '../../../shared/DataTable';
import DatePicker from '../../../shared/DatePicker';
import { cn } from '@/lib/utils';
import { NativeSelect } from '@/components/ui/native-select';
import * as stationsApi from './stations.api';

const PAGE = 30;

function toRange(from: string, to: string) {
  return { from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${addDays(to, 1)}T00:00:00`).toISOString() };
}

/** Подробности сессии: в окне на телефоне и в раскрытой строке таблицы на компьютере */
function SessionDetails({ r: detail }: { r: SessionRow }) {
  return (
          <dl className={kvGrid}>
      <dt>Начало</dt><dd>{formatDateTime(detail.startedAt)}</dd>
      {detail.lateMinutes > 0 && (<><dt>Старт с опозданием</dt><dd>{detail.lateMinutes} мин{detail.lateReason ? ` · ${detail.lateReason}` : ''}</dd></>)}
      <dt>Конец</dt><dd>{formatDateTime(detail.endedAt)}</dd>
      <dt>Оплачиваемое время</dt><dd>{formatDuration(detail.minutes ?? 0)}</dd>
      {detail.pausedSeconds > 0 && (<><dt>Паузы</dt><dd>{formatDuration(Math.round(detail.pausedSeconds / 60))}</dd></>)}
      <dt>Тариф</dt><dd>{formatUZS(detail.hourlyRate)}/час{detail.rateKind === 'group' ? ' (групповой)' : ''}</dd>
      {detail.plannedMinutes ? (<><dt>Лимит</dt><dd>{formatDuration(detail.plannedMinutes)}</dd></>) : null}
      <dt>Время</dt><dd>{formatUZS(detail.amountFinal)}</dd>
      <dt>Бар</dt><dd>{formatUZS(detail.barAmount)}</dd>
      {detail.discountAmount > 0 && (<><dt>Скидка</dt><dd className="text-money-out print:text-black">−{formatUZS(detail.discountAmount)} · {detail.discountReason}</dd></>)}
      <dt>Итого</dt><dd><b>{formatUZS(detail.totalDue)}</b></dd>
      <dt>Оплата</dt><dd>{methodLabel(detail.paymentMethod)}</dd>
      {detail.debtAmount > 0 && (<><dt>В долг</dt><dd className="text-money-debt print:text-black">{formatUZS(detail.debtAmount)}</dd></>)}
      <dt>Клиент</dt><dd>{detail.customerName ?? '—'}</dd>
      <dt>Открыл</dt><dd>{detail.openedBy ?? '—'}</dd>
      <dt>Закрыл</dt><dd>{detail.closedBy ?? '—'}</dd>
      {detail.note && (<><dt>Заметка</dt><dd>{detail.note}</dd></>)}
    </dl>
  );
}

export default function HistoryPage() {
  const { can } = useAuth();
  const full = can('reports.view');
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [urlParams] = useSearchParams();
  const [q, setQ] = useState(() => urlParams.get('q') ?? '');
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [stationId, setStationId] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState<'all' | 'closed' | 'cancelled'>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [stations, setStations] = useState<Station[]>([]);
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [total, setTotal] = useState(0);
  const [sum, setSum] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [detail, setDetail] = useState<SessionRow | null>(null);
  const dq = useDebounced(q, 350);

  useEffect(() => {
    stationsApi.listStations<Station[]>().then(setStations).catch(() => {});
  }, []);

  const params = (offset: number) => {
    const p = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (full && !urlParams.get('shiftId')) {
      const r = toRange(from, to);
      p.set('from', r.from);
      p.set('to', r.to);
    }
    if (dq.trim()) p.set('q', dq.trim());
    // Из отчёта смены: «все сессии смены»
    if (urlParams.get('shiftId')) p.set('shiftId', urlParams.get('shiftId')!);
    if (stationId) p.set('stationId', stationId);
    if (method) p.set('method', method);
    if (status !== 'all') p.set('status', status);
    return p.toString();
  };

  const load = async (append = false) => {
    setLoading(true);
    try {
      const d = await stationsApi.listSessionsByQuery<{ rows: SessionRow[]; total: number; sum: number }>(params(append ? rows.length : 0));
      setRows(append ? [...rows, ...d.rows] : d.rows);
      setTotal(d.total);
      setSum(d.sum);
      setError('');
      setUpdatedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq, from, to, stationId, method, status]);
  usePageRefresh(() => load(false));

  const activeFilters = [stationId, method, status !== 'all' ? status : ''].filter(Boolean).length;

  return (
    <div>
      <Toolbar updatedAt={updatedAt} onRefresh={() => load(false)} loading={loading}>
        <Button tone="secondary" size="sm" icon="filter" onClick={() => setFiltersOpen(true)}>
          Фильтры{activeFilters ? ` · ${activeFilters}` : ''}
        </Button>
      </Toolbar>
      <div className="flex flex-col gap-2.5">
        {/* На компьютере поиск и период — одной строкой, поля не растягиваются на весь экран */}
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-end">
        <SearchBox type="search" className="lg:max-w-[420px] lg:min-w-0 lg:flex-1" value={q} placeholder="Стол, клиент, кассир, #номер" onChange={(e) => setQ(e.target.value)}/>
        {full && !urlParams.get('shiftId') && (
          <div className={cn(formRow, 'lg:w-[420px] lg:shrink-0')}>
            <Field label="С">
              <DatePicker value={from} max={to} ariaLabel="Период с" onChange={(v) => { setFrom(v); if (v > to) setTo(v); }} />
            </Field>
            <Field label="По" error={period(from, to) || undefined}>
              <DatePicker value={to} min={from} ariaLabel="Период по" onChange={(v) => { setTo(v); if (v < from) setFrom(v); }} />
            </Field>
          </div>
        )}
        </div>
        {(!full || urlParams.get('shiftId')) && <div className="text-muted-foreground" style={{ fontSize: 13 }}>{urlParams.get('shiftId') ? `Сессии смены #${urlParams.get('shiftId')}` : 'Показаны сессии за сегодня и вашей текущей смены'}</div>}
        {/* Итог одной строкой с подписью; отменённые (0 минут) можно скрыть одним нажатием */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-muted-foreground">
            {loading && !rows.length ? (
              'Загрузка…'
            ) : (
              <>
                Итого за период: {total} {plural(total, 'сессия', 'сессии', 'сессий')} · <b className="text-foreground tabular-nums">{formatUZS(sum)}</b>
              </>
            )}
          </span>
          <span className="flex-1" />
          <Switch checked={status === 'closed'} onChange={(v) => setStatus(v ? 'closed' : 'all')} label="Скрыть отменённые" />
        </div>
      </div>

      {error && <div className="mt-3"><ErrorState message={error} onRetry={() => load(false)} /></div>}
      <div className={cn(cardList, 'mt-3')}>
        {loading && !rows.length ? (
          <Skeleton lines={5} />
        ) : rows.length === 0 ? (
          <EmptyState icon="history" title="Сессий не найдено" text="Измените период или фильтры." />
        ) : desktop ? (
          <DataTable
            caption="Сессии"
            rows={rows}
            rowKey={(r) => r.id}
            rowClass={(r) => (r.status === 'cancelled' ? '[&>td]:opacity-60' : '')}
            columns={[
              { key: 'id', title: '№', width: '64px', render: (r) => <span className="text-faint tabular-nums">#{r.id}</span> },
              { key: 'st', title: 'Стол', render: (r) => <b>{r.stationName}</b> },
              {
                key: 'time',
                title: 'Время',
                render: (r) => (
                  <span className="tabular-nums">
                    {formatDateTime(r.startedAt)}–{formatTime(r.endedAt)}
                  </span>
                ),
              },
              { key: 'dur', title: 'Длительность', render: (r) => formatDuration(r.minutes ?? 0) },
              { key: 'who', title: 'Клиент', render: (r) => r.customerName ?? <span className="text-faint">—</span> },
              { key: 'by', title: 'Закрыл', render: (r) => r.closedBy ?? '—' },
              {
                key: 'sum',
                title: 'Сумма',
                align: 'right',
                render: (r) => (r.status === 'cancelled' ? <Badge tone="danger">Отменена</Badge> : <b className="tabular-nums">{formatUZS(r.totalDue)}</b>),
              },
              {
                key: 'pay',
                title: 'Оплата',
                render: (r) =>
                  r.status === 'cancelled' ? null : (
                    <Badge tone={r.paymentMethod === 'debt' ? 'warning' : r.paymentMethod === 'card' || r.paymentMethod === 'online' ? 'info' : r.paymentMethod === 'mixed' ? 'accent' : 'success'}>
                      {methodLabel(r.paymentMethod)}
                    </Badge>
                  ),
              },
            ]}
            expand={(r) => (
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-[18px] [&_dl]:m-0 [&_dl]:grid-cols-[repeat(3,auto_minmax(0,1fr))] [&_dl]:gap-x-3.5 [&_dl]:gap-y-1.5 [&_dl]:text-[13.5px] [&_dl_dd]:m-0 [&_dl_dd]:text-left [&_dl_dt]:whitespace-nowrap">
                <SessionDetails r={r} />
                <div className="flex flex-col items-stretch gap-2">
                  <Button tone="secondary" size="sm" icon="filter" onClick={() => setStationId(String(r.stationId))}>
                    Только «{r.stationName}»
                  </Button>
                  {r.customerName && (
                    <Button tone="secondary" size="sm" icon="search" onClick={() => setQ(r.customerName ?? '')}>
                      Все сессии клиента
                    </Button>
                  )}
                </div>
              </div>
            )}
          />
        ) : (
          rows.map((r) => (
            <button key={r.id} type="button" {...cardItem({ button: true })} onClick={() => setDetail(r)}>
              <div className={itemMain}>
                <div className={itemTitle}>
                  {r.stationName} <span className="text-faint">#{r.id}</span>
                </div>
                <div className={itemSub}>
                  {formatDateTime(r.startedAt)}–{formatTime(r.endedAt)} · {formatDuration(r.minutes ?? 0)}
                  {r.customerName ? ` · ${r.customerName}` : ''}
                </div>
                <div className={itemSub}>
                  {r.closedBy ?? '—'}
                  {r.lateMinutes > 0 && <Badge tone="warning" icon="clock">с опозданием {r.lateMinutes} мин</Badge>}
                </div>
              </div>
              <div className={itemSide}>
                {r.status === 'cancelled' ? (
                  <Badge tone="danger">Отменена</Badge>
                ) : (
                  <>
                    <b className="tabular-nums">{formatUZS(r.totalDue)}</b>
                    <Badge tone={r.paymentMethod === 'debt' ? 'warning' : r.paymentMethod === 'card' || r.paymentMethod === 'online' ? 'info' : r.paymentMethod === 'mixed' ? 'accent' : 'success'}>
                      {methodLabel(r.paymentMethod)}
                    </Badge>
                  </>
                )}
              </div>
            </button>
          ))
        )}
        {rows.length < total && (
          <Button tone="secondary" block loading={loading} onClick={() => load(true)}>
            Показать ещё ({total - rows.length})
          </Button>
        )}
      </div>

      {filtersOpen && (
        <Sheet title="Фильтры" onClose={() => setFiltersOpen(false)} footer={
          <div className={sheetActions}>
            <Button tone="secondary" onClick={() => { setStationId(''); setMethod(''); setStatus('all'); }}>Сбросить</Button>
            <Button tone="primary" onClick={() => setFiltersOpen(false)}>Готово</Button>
          </div>
        }>
          <Field label="Точка">
            <NativeSelect value={stationId} onChange={(e) => setStationId(e.target.value)}>
              <option value="">Все точки</option>
              {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Оплата">
            <NativeSelect value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">Любая</option>
              <option value="cash">Наличные</option>
              <option value="card">Карта</option>
              <option value="debt">В долг</option>
              <option value="mixed">Смешанная</option>
            </NativeSelect>
          </Field>
          <Field label="Статус">
            <Segmented block value={status} onChange={setStatus} options={[{ value: 'all', label: 'Все' }, { value: 'closed', label: 'Закрытые' }, { value: 'cancelled', label: 'Отменённые' }]} />
          </Field>
        </Sheet>
      )}

      {detail && (
        <Sheet title={`${detail.stationName} · сессия #${detail.id}`} onClose={() => setDetail(null)}>
          <SessionDetails r={detail} />
        </Sheet>
      )}
    </div>
  );
}
