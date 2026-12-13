import { useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { useMediaQuery, useNow, usePolling } from '../../shared/hooks';
import { addDays, formatUZS, todayISO } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Button, Toolbar } from '../../shared/ui';
import type { Announcement } from '../settings';
import type { ModuleKey } from '../../shared/types';
import { screens, type AccessCtx, type AlertItem, type PultCtx } from '../../shared/screens';
import { ScreenPart } from '../../shared/ScreenPart';
import type { Handover } from '../shift';
import type { Report } from '../reports';
import { useIndustry, useTerms } from '../../shared/industry';
import { loadQuickPos } from '../bar';
import { loadOpenShift, shiftApi } from '../shift';
import { Panel, calm, legend } from './components/parts';
import { PultKpis } from './components/Kpis';
import { cn } from '@/lib/utils';
import { AttentionList, buildAlerts } from './components/Attention';
import { Announcements, ShiftTeam } from './components/Team';
import { ActivityFeed, BarToday, DebtsPanel, HourlyChart, MoneyToday, businessDayWindow, type ActivityRow, type CallRow } from './components/panels';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { paymentsApi } from '../payments';
import { debtsApi } from '../debts';
import * as pultApi from './pult.api';
import { reportsApi } from '../reports';

type Tab = 'main' | 'alerts' | 'today';
const none = <T,>() => Promise.resolve(null as T | null);

/**
 * Главный экран — «пульт» бизнеса.
 * Компьютер: всё на одном экране — табло, главная панель модуля (живой зал), что требует внимания, что только что
 * произошло, деньги, долги, бар. Телефон: те же данные на вкладках «главная панель · Важное · Сегодня».
 * Части отраслей (зал, плитки, панели, пункты внимания, доли выручки) — из описаний модулей (pult).
 */
export default function PultPage() {
  const { user, can, canAny, hasModule } = useAuth();
  const terms = useTerms();
  const industry = useIndustry();
  const navigate = useNavigate();
  const desktop = useMediaQuery('(min-width: 1024px)');
  // Счётчики, предупреждения и лента — раз в 5 секунд; секундные таймеры столов тикают сами внутри табло
  const now = useNow(5000);
  const { summary: sm, refresh: refreshSummary } = useSummary();
  const withShifts = hasModule('shifts');
  const withBar = hasModule('bar');
  const withDebts = hasModule('debts');
  const showMoney = can('reports.view');
  const seeDebts = withDebts && canAny('debts.manage', 'reports.view');

  // Части пульта из модулей: показываются, если модуль включён (или по своему условию)
  const access: AccessCtx = { user, can, canAny, hasModule };
  const parts = screens().flatMap((x) => (x.pult ? [{ p: x.pult, key: x.module, on: hasModule(x.module as ModuleKey) }] : []));
  const shown = <T extends { when?(c: AccessCtx, on: boolean): boolean }>(part: T | undefined, on: boolean): part is T => !!part && (part.when ? part.when(access, on) : on);
  const main = parts.find((x) => shown(x.p.main, x.on));
  /** Выручка на пульте — там, где её считает сводка за день: бар и модули с pult.sells (время, услуги) */
  const sells = withBar || parts.some((x) => x.on && x.p.sells);
  const hasMain = !!main;

  const [tab, setTab] = useState<Tab>(hasMain ? 'main' : 'alerts');
  const [openShift, setOpenShift] = useState(false);
  const [request, setRequest] = useState<PultCtx['request']>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [modAlerts, setModAlerts] = useState<Record<string, AlertItem[]>>({});
  // Одна постоянная функция на модуль: часть сообщает пункты, когда они меняются
  const reporters = useRef(new Map<string, (items: AlertItem[]) => void>());
  const reportAlerts = (key: string) => {
    let f = reporters.current.get(key);
    if (!f) {
      f = (items: AlertItem[]) => setModAlerts((m) => ({ ...m, [key]: items }));
      reporters.current.set(key, f);
    }
    return f;
  };

  const win = businessDayWindow(sm?.business.openTime ?? '10:00', sm?.business.closeTime ?? '02:00', now);
  const today = todayISO();

  const payCfg = usePolling(() => paymentsApi.onlineConfig<{ on: boolean; test: boolean }>(), 60_000);
  // Оплачено по QR, но в расчёт не попало — деньги гостя надо провести или вернуть (видно тем, кто принимает деньги)
  // Опрос и при выключенной оплате: тестовая выключается сама через сутки, а деньги гостя остаются непроведёнными
  const qrUnused = usePolling(() => paymentsApi.listOnlinePayments<Array<{ id: number; amount: number }>>('unused').catch(() => []), 60_000);
  const rep = usePolling(() => (showMoney ? reportsApi.loadBrief<Report>(today, today) : none<Report>()), 60000, [showMoney, today]);
  const repY = usePolling(
    () => (showMoney ? reportsApi.loadBrief<Report>(addDays(today, -1), addDays(today, -1)) : none<Report>()),
    600000,
    [showMoney, today],
  );
  const act = usePolling(() => reportsApi.loadActivity<{ rows: ActivityRow[] }>(), 20000);
  const calls = usePolling(() => (seeDebts ? debtsApi.listCalls<{ rows: CallRow[] }>() : none<{ rows: CallRow[] }>()), 120000, [seeDebts]);
  const ann = usePolling(() => pultApi.listAnnouncements<{ rows: Announcement[] }>(), 120000);
  const shiftId = sm?.shift?.id ?? null;
  const ho = usePolling(() => (withShifts ? shiftApi.getHandover<Handover>() : none<Handover>()), 0, [withShifts, shiftId]);
  const refreshAll = async () => {
    setRefreshKey((k) => k + 1);
    await Promise.all([rep.refresh(), act.refresh(), calls.refresh(), ann.refresh()]);
  };
  usePageRefresh(refreshAll);

  const shift = sm?.shift ?? null;

  const ctx: PultCtx = {
    now,
    desktop,
    window: win,
    refreshKey,
    open: (target, id) => {
      if (!desktop) setTab('main');
      setRequest({ target, id, n: Date.now() });
    },
    request,
    requestHandled: () => setRequest(null),
  };
  const alerts = buildAlerts({
    summary: sm,
    extra: [
      ...parts.flatMap((x) => (shown(x.p.alerts, x.on) ? modAlerts[x.key] ?? [] : [])),
      ...((qrUnused.data ?? []).length > 0
        ? [
            {
              id: 'qr-unused',
              tone: 'warning' as const,
              title: `Оплачено по QR, но не проведено: ${qrUnused.data!.length}`,
              sub: `на ${formatUZS(qrUnused.data!.reduce((sum, x) => sum + x.amount, 0))} — проведите или верните гостю`,
              action: can('settings.manage') ? 'Открыть' : 'Понятно',
              run: () => (can('settings.manage') ? navigate('/settings?tab=payments') : undefined),
            },
          ]
        : []),
    ],
    can: (p) => can(p as never),
    hasModule: (m) => hasModule(m as never),
    go: navigate,
    openShift: () => setOpenShift(true),
  }).filter((a) => a.id !== 'shift');
  const urgent = alerts.filter((a) => a.tone === 'danger').length;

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

  const kpis = (
    <PultKpis
      showMoney={showMoney}
      sells={sells}
      delta={delta}
      shift={shift}
      hours={hours}
      elapsedIdx={elapsedIdx}
      todayByHour={todayByHour}
      sm={sm}
      withShifts={withShifts}
      modules={(i) => parts.map((x) => (shown(x.p.kpis, x.on) ? <ScreenPart key={x.key} load={x.p.kpis.load} props={{ ...ctx, i }} /> : null))}
    />
  );


  // Главная панель модуля (зал клуба) и панели модулей
  const board = main && shown(main.p.main, main.on) && <ScreenPart load={main.p.main.load} props={ctx} />;
  const mainTab = main?.p.main?.tab(sm ?? null);
  const panels = (slot: 'top' | 'lower') =>
    parts
      .flatMap((x) => (x.p.panels ?? []).filter((pp) => pp.slot === slot && shown(pp, x.on)).map((pp, i) => ({ pp, key: `${x.key}-${slot}-${i}` })))
      .sort((a, b) => a.pp.order - b.pp.order)
      .map(({ pp, key }) => <ScreenPart key={key} load={pp.load} props={ctx} />);
  const topPanels = panels('top');
  const top = topPanels.length > 0 && <>{topPanels}</>;
  // Источники пунктов «Требует внимания»: ничего не рисуют
  const alertSources = parts.map((x) =>
    shown(x.p.alerts, x.on) ? <ScreenPart key={`alerts-${x.key}`} load={x.p.alerts.load} props={{ ...ctx, report: reportAlerts(x.key) }} /> : null,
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

  // Продаж по часам ещё нет ни сегодня, ни вчера — вместо пустого графика одна строка
  const hasHourly = todayByHour.some((h) => h.revenue > 0) || (ydayByHour ?? []).some((h) => h.revenue > 0);
  const lower = (
    <div className="flex flex-col gap-3.5">
      {panels('lower')}
      {/* Панели разной высоты встают колонками без дыр (на компьютере) */}
      <div className="flex flex-col gap-3.5 [&>[data-slot=card]]:m-0 lg:block lg:columns-[3_320px] lg:gap-x-3.5 lg:[&>[data-slot=card]]:mb-3.5 lg:[&>[data-slot=card]]:break-inside-avoid">
      {desktop && team}
      {desktop && announcements && activityPanel()}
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
            hasHourly ? (
              <span className={legend}>
                <span><i className="inline-block size-3 rounded-[4px] bg-primary" />сегодня</span>
                {ydayByHour && <span><i className="inline-block h-[3px] w-3 rounded-[2px] bg-money-debt" />вчера</span>}
              </span>
            ) : undefined
          }
        >
          {hasHourly ? <HourlyChart today={todayByHour} yesterday={ydayByHour} hours={hours} nowHour={nowHour} /> : <div className={calm}>Продаж по часам пока нет — график появится с первой оплатой.</div>}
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
  const quickPos = withBar && can('bar.sell') && <ScreenPart load={loadQuickPos} props={{ onSold: () => setRefreshKey((k) => k + 1) }} />;

  return (
    <div className="flex flex-col gap-3.5 [&_.toolbar]:mb-0">
      <Toolbar updatedAt={act.updatedAt} onRefresh={async () => { await Promise.all([refreshAll(), refreshSummary()]); }} />
      {alertSources}
      {payCfg.data?.test && (
        <Alert variant="warning">
          Тестовая оплата включена: гость может нажать «оплачено», деньги при этом не списываются. Выключится сама через сутки или в Настройки → Оплата и чеки.
        </Alert>
      )}
      {shiftBanner}

      {desktop ? (
        <>
          {kpis}
          {top}
          <div
            className={cn(
              'grid items-start gap-3.5',
              hasMain ? 'grid-cols-[minmax(0,1fr)_340px] lg:max-xl:grid-cols-[minmax(0,1fr)]' : 'grid-cols-[repeat(auto-fit,minmax(320px,1fr))]',
            )}
          >
            {board}
            <aside className={cn('min-w-0 flex-col gap-3.5', hasMain ? 'flex lg:max-xl:grid lg:max-xl:grid-cols-2' : 'contents')}>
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
              {hasMain && mainTab && (
                <TabsTrigger value="main">
                  {mainTab.label} {mainTab.count && <span className="text-[12px] text-muted-foreground tabular-nums">{mainTab.count}</span>}
                </TabsTrigger>
              )}
              <TabsTrigger value="alerts">
                Важное
                {alerts.length + (annRows?.length ?? 0) > 0 && <span className={cn('h-5 min-w-5 rounded-[99px] px-1.5 text-[11px] leading-5 font-extrabold text-[#0b0f15] in-data-[theme=light]:text-white', urgent ? 'bg-money-out' : 'bg-money-debt')}>{alerts.length + (annRows?.length ?? 0)}</span>}
              </TabsTrigger>
              <TabsTrigger value="today">Сегодня</TabsTrigger>
            </TabsList>
            {hasMain && (
              <TabsContent value="main" className="contents">
                {board}
                {quickPos}
              </TabsContent>
            )}
            <TabsContent value="alerts" className="flex flex-col gap-2.5">
              {top}
              {announcements}
              {attention}
              {team}
              {activity}
            </TabsContent>
            <TabsContent value="today" className="flex flex-col gap-2.5">
              {kpis}
              {lower}
              {!hasMain && quickPos}
            </TabsContent>
          </Tabs>
        </>
      )}

      {openShift && (
        <ScreenPart
          load={loadOpenShift}
          props={{
            onClose: () => setOpenShift(false),
            onDone: () => {
              setOpenShift(false);
              refreshSummary();
            },
          }}
        />
      )}
    </div>
  );
}
