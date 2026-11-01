import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useMediaQuery, useNow, usePolling, useStoredState } from '../shared/hooks';
import { addDays, formatTime, formatUZS, isoDate, plural, todayISO } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Button, Chips, EmptyState, ErrorState, Segmented, SkeletonGrid, Toolbar } from '../shared/ui';
import type { Announcement, Booking, FloorPlan, Handover, Report, SalonMaster, SessionRow, Station, Visit } from '../shared/types';
import SalonToday from '../components/pult/SalonToday';
import { useIndustry, useTerms } from '../shared/industry';
import StationBoard from '../components/StationBoard';
import { stationsGrid } from '../components/StationCard';
import QuickPos from '../components/QuickPos';
import OpenShiftSheet from '../components/OpenShiftSheet';
import { stationView } from '../components/plan/FloorPlanLive';
import { CountUp, DashKpi, Panel, Sparkline, legend, panelActions, panelHead, panelTitle, rise } from '../components/pult/parts';
import { cn } from '@/lib/utils';
import { AttentionList, buildAlerts } from '../components/pult/Attention';
import { Announcements, ShiftTeam } from '../components/pult/Team';
import {
  ActivityFeed,
  BarToday,
  DayTimeline,
  DebtsPanel,
  HourlyChart,
  MoneyToday,
  TimelineLegend,
  clubDayWindow,
  type ActivityRow,
  type CallRow,
} from '../components/pult/panels';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

type Tab = 'tables' | 'alerts' | 'today';
type View = 'auto' | 'map' | 'cards';
const none = <T,>() => Promise.resolve(null as T | null);

/**
 * Главный экран — «пульт» бизнеса.
 * Компьютер: всё на одном экране — табло, живой зал, что требует внимания, что только что произошло, деньги, брони, долги, бар.
 * Телефон: те же данные на трёх вкладках «Столы · Важное · Сегодня», без длинной ленты.
 */
/** Полоска занятости в плитке «Точки» */
const OCC = { busy: 'bg-primary', paused: 'bg-pause', up: 'bg-money-out', soon: 'bg-money-debt', free: 'bg-[rgba(52,194,111,0.45)]' } as const;

export default function PultPage() {
  const { can, canAny, hasModule } = useAuth();
  const terms = useTerms();
  const industry = useIndustry();
  const navigate = useNavigate();
  const desktop = useMediaQuery('(min-width: 1024px)');
  // Счётчики, предупреждения и лента — раз в 5 секунд; секундные таймеры столов тикают сами внутри табло
  const now = useNow(5000);
  const { summary: sm, refresh: refreshSummary } = useSummary();
  const withStations = hasModule('stations');
  const withShifts = hasModule('shifts');
  const withBar = hasModule('bar');
  const withDebts = hasModule('debts');
  const withBookings = withStations && hasModule('bookings');
  const withSalon = hasModule('salon') && canAny('visits.manage', 'visits.own');
  const showMoney = can('reports.view');
  /** Выручка есть только там, где что-то продают: время, услуги салона или бар */
  const sells = withStations || withBar || hasModule('salon');
  const seeDebts = withDebts && canAny('debts.manage', 'reports.view');

  const [tab, setTab] = useState<Tab>(withStations ? 'tables' : 'alerts');
  const [openShift, setOpenShift] = useState(false);
  const [openReq, setOpenReq] = useState<{ stationId: number; n: number } | null>(null);
  const [viewPref, setView] = useStoredState<View>('tillo.stations.view', 'auto');
  const [floorPref, setFloor] = useStoredState<number>('tillo.stations.floor', 0);

  const win = clubDayWindow(sm?.club.openTime ?? '10:00', sm?.club.closeTime ?? '02:00', now);
  const today = todayISO();
  const dayISO = isoDate(new Date(win.from));

  const st = usePolling(() => (withStations ? api<Station[]>('/api/stations') : Promise.resolve([] as Station[])), 10000, [withStations]);
  const planQ = usePolling(() => (withStations ? api<FloorPlan>('/api/plan') : none<FloorPlan>()), 60000, [withStations]);
  const rep = usePolling(() => (showMoney ? api<Report>(`/api/reports?from=${today}&to=${today}`) : none<Report>()), 60000, [showMoney, today]);
  const repY = usePolling(
    () => (showMoney ? api<Report>(`/api/reports?from=${addDays(today, -1)}&to=${addDays(today, -1)}`) : none<Report>()),
    600000,
    [showMoney, today],
  );
  const act = usePolling(() => api<{ rows: ActivityRow[] }>('/api/reports/activity?limit=12'), 20000);
  const calls = usePolling(() => (seeDebts ? api<{ rows: CallRow[] }>('/api/debts/calls') : none<{ rows: CallRow[] }>()), 120000, [seeDebts]);
  const bk = usePolling(() => (withBookings ? api<{ rows: Booking[] }>(`/api/bookings?date=${dayISO}`) : none<{ rows: Booking[] }>()), 60000, [withBookings, dayISO]);
  const sess = usePolling(
    () =>
      withStations
        ? api<{ rows: SessionRow[] }>(`/api/sessions?from=${encodeURIComponent(new Date(win.from).toISOString())}&to=${encodeURIComponent(new Date(win.to).toISOString())}&status=closed&limit=200`)
        : none<{ rows: SessionRow[] }>(),
    60000,
    [withStations, win.from],
  );
  const ann = usePolling(() => api<{ rows: Announcement[] }>('/api/announcements'), 120000);
  // Салон: записи и очередь на сегодня, мастера с часами работы
  const salonDay = usePolling(() => (withSalon ? api<{ visits: Visit[] }>('/api/salon/visits') : none<{ visits: Visit[] }>()), 20000, [withSalon]);
  const salonMasters = usePolling(() => (withSalon ? api<SalonMaster[]>('/api/salon/masters') : none<SalonMaster[]>()), 60000, [withSalon]);
  const shiftId = sm?.shift?.id ?? null;
  const ho = usePolling(() => (withShifts ? api<Handover>('/api/shifts/handover') : none<Handover>()), 0, [withShifts, shiftId]);
  usePageRefresh(async () => {
    await Promise.all([st.refresh(), planQ.refresh(), rep.refresh(), act.refresh(), calls.refresh(), bk.refresh(), sess.refresh(), ann.refresh(), salonDay.refresh(), salonMasters.refresh()]);
  });

  const stations = (st.data ?? []).filter((s) => s.isActive);
  const ordered = [...stations.filter((s) => s.activeSession), ...stations.filter((s) => !s.activeSession)];
  const shift = sm?.shift ?? null;
  const upcoming = sm?.bookings?.upcoming ?? [];

  const openStation = (id: number) => {
    if (!desktop) setTab('tables');
    setOpenReq({ stationId: id, n: Date.now() });
  };
  const alerts = buildAlerts({
    summary: sm,
    stations,
    now,
    can: (p) => can(p as never),
    hasModule: (m) => hasModule(m as never),
    openStation,
    go: navigate,
    openShift: () => setOpenShift(true),
  }).filter((a) => a.id !== 'shift');
  const urgent = alerts.filter((a) => a.tone === 'danger').length;

  // ---------- Табло ----------
  const counts = { busy: 0, up: 0, paused: 0, soon: 0, free: 0 };
  for (const s of stations) {
    const v = stationView(s, now, upcoming).status;
    counts[v === 'ending' ? 'busy' : v]++;
  }
  const busyCount = counts.busy + counts.up + counts.paused;
  const hours: number[] = [];
  for (let t = win.from; t < win.to; t += 3600000) hours.push(new Date(t).getHours());
  const nowHour = new Date(now).getHours();
  const todayByHour = rep.data?.byHour ?? [];
  const ydayByHour = repY.data?.byHour ?? null;
  const elapsedIdx = hours.indexOf(nowHour);
  let delta: number | null = null;
  if (ydayByHour && elapsedIdx >= 0) {
    const y = new Map(ydayByHour.map((h) => [h.hour, h.revenue]));
    const frac = new Date(now).getMinutes() / 60;
    const ySoFar = hours.slice(0, elapsedIdx).reduce((s, h) => s + (y.get(h) ?? 0), 0) + (y.get(nowHour) ?? 0) * frac;
    const tSoFar = todayByHour.reduce((s, h) => s + h.revenue, 0);
    if (ySoFar > 0) delta = Math.round((tSoFar / ySoFar - 1) * 100);
  }
  const bookingsToday = (bk.data?.rows ?? []).filter((b) => b.status === 'booked' || b.status === 'arrived');

  let ki = 0;
  const kpis = (
    <div className="flex flex-wrap gap-3">
      {showMoney && sells ? (
        <DashKpi
          i={ki++}
          icon="chart"
          label="Выручка сегодня"
          tone="in"
          onClick={() => navigate('/reports')}
          sub={
            delta !== null ? (
              <>
                <b className={delta >= 0 ? 'text-money-in' : 'text-money-out'}>
                  {delta >= 0 ? '+' : ''}
                  {delta}%
                </b>{' '}
                к вчера на это время
              </>
            ) : shift ? (
              `смена: ${formatUZS(shift.revenue)}`
            ) : undefined
          }
          aside={<Sparkline values={hours.slice(0, elapsedIdx + 1).map((h) => todayByHour.find((x) => x.hour === h)?.revenue ?? 0)} />}
        >
          {sm?.today ? <CountUp value={sm.today.revenue} suffix="сум" /> : '—'}
        </DashKpi>
      ) : (
        withShifts && (
          <DashKpi i={ki++} icon="chart" label="Выручка смены" tone="in" onClick={() => navigate('/shift')}>
            {shift ? <CountUp value={shift.revenue} suffix="сум" /> : '—'}
          </DashKpi>
        )
      )}
      {withShifts && (
        <DashKpi i={ki++} icon="cash" label="В кассе" onClick={() => navigate('/shift')} sub={shift ? `наличные · смена с ${formatTime(shift.openedAt)}` : 'смена не открыта'}>
          {shift ? <CountUp value={shift.expectedCash} suffix="сум" /> : '—'}
        </DashKpi>
      )}
      {withStations && (
        <DashKpi
          i={ki++}
          icon="grid"
          label="Точки"
          tone={counts.up ? 'out' : undefined}
          onClick={() => navigate('/stations')}
          aside={
            <span className="mt-1.5 flex h-2 w-full overflow-hidden rounded-[99px] bg-surface-2" aria-hidden="true">
              {(['busy', 'paused', 'up', 'soon', 'free'] as const).map((k) => (
                <i key={k} className={cn('block h-full [transition:width_0.6s]', OCC[k])} style={{ width: `${stations.length ? (counts[k] / stations.length) * 100 : 0}%` }} />
              ))}
            </span>
          }
        >
          {busyCount}
          <small> из {stations.length} заняты</small>
        </DashKpi>
      )}
      {withBookings && (
        <DashKpi
          i={ki++}
          icon="calendar"
          label="Брони сегодня"
          onClick={() => navigate('/bookings')}
          sub={upcoming[0] ? `ближайшая ${formatTime(upcoming[0].startsAt)} · ${upcoming[0].stationName}` : 'больше нет'}
        >
          {bookingsToday.length}
          <small> {plural(bookingsToday.length, 'бронь', 'брони', 'броней')}</small>
        </DashKpi>
      )}
      {seeDebts && (
        <DashKpi
          i={ki++}
          icon="debt"
          label="Долги клиентов"
          tone="debt"
          onClick={() => navigate('/debtors')}
          sub={
            sm ? (
              <>
                {sm.debts.customers} {plural(sm.debts.customers, 'клиент', 'клиента', 'клиентов')}
                {sm.debts.dueCount > 0 && <b className="text-money-out"> · {sm.debts.dueCount} позвонить</b>}
              </>
            ) : undefined
          }
        >
          {sm ? <CountUp value={sm.debts.total} suffix="сум" /> : '—'}
        </DashKpi>
      )}
      {!showMoney && withShifts && (
        <DashKpi i={ki++} icon="card" label="Карта за смену" onClick={() => navigate('/shift')}>
          {shift ? <CountUp value={shift.cardIn} suffix="сум" /> : '—'}
        </DashKpi>
      )}
    </div>
  );

  // ---------- Зал: карта или карточки ----------
  const plan = planQ.data;
  const activeIds = new Set(stations.map((s) => s.id));
  const placements = (plan?.placements ?? []).filter((p) => activeIds.has(p.stationId));
  const view: 'map' | 'cards' = viewPref === 'auto' ? (desktop && placements.length > 0 ? 'map' : 'cards') : viewPref;
  const floor = plan?.floors.find((f) => f.id === floorPref) ?? plan?.floors[0];
  const mapOn = view === 'map' && !!floor && placements.length > 0;
  const floorCount = (fid: number) => {
    const ids = placements.filter((p) => p.floorId === fid).map((p) => p.stationId);
    const xs = stations.filter((s) => ids.includes(s.id));
    return `${xs.filter((s) => s.activeSession).length}/${xs.length}`;
  };

  const board = withStations && (
    <Card asChild className={cn('flex min-w-0 flex-col gap-3', rise)}><section style={{ ['--i' as string]: 2 }}>
      <div className={panelHead}>
        <h2 className={panelTitle}>
          <Icon name="grid" size={16} />
          Зал
          <span className="text-muted-foreground text-[12px] font-semibold tracking-normal normal-case">
            {busyCount} из {stations.length} заняты
          </span>
        </h2>
        {/* min-w-0/max-w-full: ряд этажей прокручивается внутри карточки, а не вылезает за неё */}
        <div className={cn(panelActions, 'max-w-full min-w-0')}>
          {mapOn && plan!.floors.length > 1 && (
            <Chips scroll className="max-w-full min-w-0" value={floor!.id} onChange={setFloor} options={plan!.floors.map((f) => ({ value: f.id, label: `${f.name} · ${floorCount(f.id)}` }))} />
          )}
          {placements.length > 0 && (
            <Segmented
              value={view}
              onChange={(v) => setView(v)}
              options={[
                { value: 'map', label: 'Карта' },
                { value: 'cards', label: 'Карточки' },
              ]}
            />
          )}
        </div>
      </div>
      {st.error && <ErrorState message={st.error} onRetry={st.refresh} />}
      {st.loading && !st.data ? (
        <SkeletonGrid count={4} className={stationsGrid} />
      ) : stations.length === 0 ? (
        <EmptyState
          icon="grid"
          title="Точек пока нет"
          text="Добавьте столы и приставки в настройках."
          action={can('stations.manage') ? <Button tone="primary" onClick={() => navigate('/settings?tab=stations')}>Добавить точку</Button> : undefined}
        />
      ) : (
        <StationBoard
          stations={mapOn ? stations : ordered}
          allStations={st.data ?? []}
          reload={st.refresh}
          compact
          openRequest={openReq}
          onOpenHandled={() => setOpenReq(null)}
          map={
            mapOn
              ? {
                  floor: floor!,
                  placements: placements.filter((p) => p.floorId === floor!.id),
                  placedIds: new Set(placements.map((p) => p.stationId)),
                  mode: 'live',
                }
              : null
          }
        />
      )}
    </section></Card>
  );

  const salonPanel = withSalon && salonDay.data && (
    <Panel title="Салон сегодня" icon="scissors" i={2} actions={<Button tone="ghost" size="sm" onClick={() => navigate('/salon')}>Записи</Button>}>
      <SalonToday visits={salonDay.data.visits} masters={salonMasters.data ?? []} now={now} onOpen={() => navigate('/salon')} />
    </Panel>
  );

  const attention = (
    <Panel title="Требует внимания" icon="alert" i={3}>
      <AttentionList items={alerts} />
    </Panel>
  );
  const annRows = ann.data?.rows ?? null;
  const canAnnounce = can('settings.manage');
  const announcements = (canAnnounce || (annRows?.length ?? 0) > 0) && (
    <Panel title="Объявления" icon="bell" i={2}>
      <Announcements rows={annRows} canManage={canAnnounce} reload={ann.refresh} />
    </Panel>
  );
  const team = withShifts && (
    <Panel title="Смена" icon="shift" i={3} actions={<Button tone="ghost" size="sm" onClick={() => navigate('/shift')}>Касса</Button>}>
      <ShiftTeam shift={shift} handover={ho.data} activity={act.data?.rows ?? null} />
    </Panel>
  );
  const activityPanel = (className = '') => (
    <Panel className={className} title="Только что" icon="history" i={4} actions={can('audit.view') ? <Button tone="ghost" size="sm" onClick={() => navigate('/audit')}>Журнал</Button> : undefined}>
      <ActivityFeed rows={act.data?.rows ?? null} />
    </Panel>
  );
  const activity = activityPanel();

  const lower = (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3.5 lg:grid-flow-row-dense lg:grid-cols-[repeat(auto-fill,minmax(340px,1fr))] lg:items-stretch lg:[&>[data-slot=card]]:m-0">
      {withStations && stations.length > 0 && (
        <Panel title={withBookings ? 'Брони и игры за день' : 'Игры за день'} icon="calendar" className="col-span-full" i={5} actions={<TimelineLegend />}>
          <DayTimeline stations={stations} sessions={sess.data?.rows ?? []} bookings={bk.data?.rows ?? []} window={win} now={now} />
        </Panel>
      )}
      {desktop && team}
      {desktop && announcements && activityPanel('lg:row-span-2')}
      {showMoney && sells && rep.data && (
        <Panel title="Деньги сегодня" icon="cash" i={6} actions={<Button tone="ghost" size="sm" onClick={() => navigate('/reports')}>Отчёт</Button>}>
          <MoneyToday r={rep.data} />
        </Panel>
      )}
      {showMoney && sells && rep.data && (
        <Panel
          title="Выручка по часам"
          icon="chart"
          i={7}
          actions={
            <span className={legend}>
              <span><i className="inline-block size-3 rounded-[4px] bg-primary" />сегодня</span>
              {ydayByHour && <span><i className="inline-block h-[3px] w-3 rounded-[2px] bg-money-debt" />вчера</span>}
            </span>
          }
        >
          <HourlyChart today={todayByHour} yesterday={ydayByHour} hours={hours} nowHour={nowHour} />
        </Panel>
      )}
      {seeDebts && sm && (
        <Panel title="Долги" icon="debt" i={8} actions={<Button tone="ghost" size="sm" onClick={() => navigate('/debtors')}>Должники</Button>}>
          <DebtsPanel sm={sm} calls={calls.data?.rows ?? null} canApprove={can('debts.approve')} />
        </Panel>
      )}
      {withBar && showMoney && rep.data && (
        <Panel title={terms.barToday} icon={industry === 'shop' ? 'store' : 'cup'} i={9} actions={<Button tone="ghost" size="sm" onClick={() => navigate('/bar')}>{terms.bar}</Button>}>
          <BarToday top={rep.data.topProducts} lowStock={sm?.lowStock ?? 0} />
        </Panel>
      )}
    </div>
  );

  const shiftBanner = sm && withShifts && !shift && can('shift.open') && (
    <div className="flex min-h-[var(--tap)] w-full items-center gap-3 rounded-lg border border-[rgba(79,140,255,0.35)] bg-[var(--accent-soft)] px-3.5 py-3 text-left text-primary">
      <Icon name="shift" size={24} />
      <span className="min-w-0 flex-1 text-foreground">
        <b>Смена не открыта.</b> Старт сессий и продажи недоступны.
      </span>
      <Button tone="primary" size="sm" onClick={() => setOpenShift(true)}>
        Открыть смену
      </Button>
    </div>
  );
  const quickPos = withBar && can('bar.sell') && <QuickPos stations={st.data ?? []} onSold={st.refresh} />;

  return (
    <div className="flex flex-col gap-3.5 [&_.toolbar]:mb-0">
      <Toolbar updatedAt={st.updatedAt} onRefresh={async () => { await Promise.all([st.refresh(), rep.refresh(), act.refresh(), salonDay.refresh(), refreshSummary()]); }} />
      {shiftBanner}

      {desktop ? (
        <>
          {kpis}
          {salonPanel}
          <div
            className={cn(
              'grid items-start gap-3.5',
              withStations ? 'grid-cols-[minmax(0,1fr)_340px] lg:max-xl:grid-cols-[minmax(0,1fr)]' : 'grid-cols-[repeat(auto-fit,minmax(320px,1fr))]',
            )}
          >
            {board}
            <aside className={cn('min-w-0 flex-col gap-3.5', withStations ? 'flex lg:max-xl:grid lg:max-xl:grid-cols-2' : 'contents')}>
              {announcements}
              {attention}
              {!announcements && activity}
            </aside>
          </div>
          {lower}
          {quickPos}
        </>
      ) : (
        <>
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="contents">
            <TabsList aria-label="Пульт">
              {withStations && (
                <TabsTrigger value="tables">
                  Столы <span className="text-[12px] text-muted-foreground tabular-nums">{busyCount}/{stations.length}</span>
                </TabsTrigger>
              )}
              <TabsTrigger value="alerts">
                Важное
                {alerts.length + (annRows?.length ?? 0) > 0 && <span className={cn('h-5 min-w-5 rounded-[99px] px-1.5 text-[11px] leading-5 font-extrabold text-[#0b0f15] in-data-[theme=light]:text-white', urgent ? 'bg-money-out' : 'bg-money-debt')}>{alerts.length + (annRows?.length ?? 0)}</span>}
              </TabsTrigger>
              <TabsTrigger value="today">Сегодня</TabsTrigger>
            </TabsList>
            {withStations && (
              <TabsContent value="tables" className="contents">
                {board}
                {quickPos}
              </TabsContent>
            )}
            <TabsContent value="alerts" className="flex flex-col gap-2.5">
              {salonPanel}
              {announcements}
              {attention}
              {team}
              {activity}
            </TabsContent>
            <TabsContent value="today" className="flex flex-col gap-2.5">
              {kpis}
              {lower}
              {!withStations && quickPos}
            </TabsContent>
          </Tabs>
        </>
      )}

      {openShift && (
        <OpenShiftSheet
          onClose={() => setOpenShift(false)}
          onDone={() => {
            setOpenShift(false);
            refreshSummary();
          }}
        />
      )}
    </div>
  );
}
