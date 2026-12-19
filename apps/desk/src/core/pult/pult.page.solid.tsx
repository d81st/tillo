/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, mergeProps, Show, type JSX } from 'solid-js';
import { createStore } from 'solid-js/store';
import { cn } from '@/lib/utils';
import { addDays, formatUZS, isoDate } from '../../shared/format';
import { MONEY_TOPICS } from '../../shared/live.topics';
import { screens, type AccessCtx, type AlertItem, type PultCtx, type PultScreen } from '../../shared/screens';
import type { ModuleKey } from '../../shared/types';
import QuickPos from '../bar/components/QuickPos.solid';
import * as debtsApi from '../debts/debts.api';
import * as paymentsApi from '../payments/payments.api';
import * as reportsApi from '../reports/reports.api';
import type { Report } from '../reports/reports.types';
import type { Announcement } from '../settings/settings.types';
import OpenShiftSheet, { HANDOVER_TOPICS } from '../shift/components/OpenShiftSheet.solid';
import * as shiftApi from '../shift/shift.api';
import type { Handover } from '../shift/shift.types';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery, createMediaQuery, createNow } from '../../solid/shared/hooks';
import { Icon } from '../../solid/shared/icons.solid';
import { useTerms } from '../../solid/shared/industry';
import { useNavigate } from '../../solid/shared/router';
import { ScreenPart } from '../../solid/shared/ScreenPart.solid';
import { usePageRefresh, useSummary, useSummaryRefresh } from '../../solid/shared/summary';
import { Alert } from '../../solid/components/ui/parts.solid';
import { Tabs } from '../../solid/components/ui/tabs.solid';
import { Button, Toolbar } from '../../solid/shared/ui';
import { AttentionList, buildAlerts } from './components/Attention.solid';
import { PultKpis } from './components/Kpis.solid';
import { ActivityFeed, BarToday, DebtsPanel, HourlyChart, MoneyToday, type CallRow } from './components/panels.solid';
import { Panel, calm, legend } from './components/parts.solid';
import { Announcements, ShiftTeam } from './components/Team.solid';
import { businessDayWindow } from './pult.time';
import type { ActivityItem } from '../../shared/screens';
import * as pultApi from './pult.api';

type Tab = 'main' | 'alerts' | 'today';
const none = <T,>() => Promise.resolve(null as T | null);

/**
 * Главный экран — «пульт» бизнеса (как pult.page.tsx).
 * Компьютер: всё на одном экране — табло, главная панель модуля (живой зал), что требует внимания, что только что
 * произошло, деньги, долги, бар. Телефон: те же данные на вкладках «главная панель · Важное · Сегодня».
 * Части отраслей (зал, плитки, панели, пункты внимания, доли выручки) — из описаний модулей (pult), теперь на Solid.
 * Живые данные: продажа, оплата, долг, расход, объявление на другом устройстве видны сразу — раньше лента «Только что»
 * опрашивалась раз в 20 секунд, деньги — раз в минуту, долги и объявления — раз в 2 минуты.
 */
export default function PultPage() {
  const { user, can, canAny, hasModule } = useAuth();
  const terms = useTerms();
  const navigate = useNavigate();
  const desktop = createMediaQuery('(min-width: 1024px)');
  // Счётчики, предупреждения и лента — раз в 5 секунд; секундные таймеры столов тикают сами внутри табло
  const now = createNow(5000);
  const sm = useSummary();
  const refreshSummary = useSummaryRefresh();
  const withShifts = () => hasModule('shifts');
  const withBar = () => hasModule('bar');
  const showMoney = () => can('reports.view');
  const seeDebts = () => hasModule('debts') && canAny('debts.manage', 'reports.view');

  // Части пульта из модулей: показываются, если модуль включён (или по своему условию)
  const access: AccessCtx = {
    get user() {
      return user();
    },
    can,
    canAny,
    hasModule,
  } as AccessCtx;
  const parts = createMemo(() => screens().flatMap((x) => (x.pult ? [{ p: x.pult, key: x.module, on: hasModule(x.module as ModuleKey) }] : [])));
  const shown = <T extends { when?(c: AccessCtx, on: boolean): boolean }>(part: T | undefined, on: boolean): part is T => !!part && (part.when ? part.when(access, on) : on);
  const main = createMemo(() => parts().find((x) => shown(x.p.main, x.on)));
  /** Выручка на пульте — там, где её считает сводка за день: бар и модули с pult.sells (время, услуги) */
  const sells = () => withBar() || parts().some((x) => x.on && x.p.sells);
  const hasMain = () => !!main();

  const [tab, setTab] = createSignal<Tab>(main() ? 'main' : 'alerts');
  const [openShift, setOpenShift] = createSignal(false);
  const [request, setRequest] = createSignal<PultCtx['request']>(null);
  const [refreshKey, setRefreshKey] = createSignal(0);
  const [modAlerts, setModAlerts] = createStore<Record<string, AlertItem[]>>({});

  const win = createMemo(() => businessDayWindow(sm()?.business.openTime ?? '10:00', sm()?.business.closeTime ?? '02:00', now()), undefined, {
    equals: (a, b) => a.from === b.from && a.to === b.to,
  });
  const today = createMemo(() => isoDate(new Date(now())));

  const payCfg = createLiveQuery({ fetch: () => paymentsApi.onlineConfig<{ on: boolean; test: boolean }>(), topics: ['online-payments', 'settings'], pollMs: 60_000, refreshMs: 600_000 });
  // Оплачено по QR, но в расчёт не попало — деньги гостя надо провести или вернуть (видно тем, кто принимает деньги)
  const qrUnused = createLiveQuery({
    fetch: () => paymentsApi.listOnlinePayments<Array<{ id: number; amount: number }>>('unused').catch(() => []),
    topics: ['online-payments', 'sessions', 'sales', 'payments', 'cafe', 'hotel', 'shop', 'salon'],
    pollMs: 60_000,
  });
  const rep = createLiveQuery({
    source: () => [showMoney(), today()] as const,
    fetch: ([on, d]) => (on ? reportsApi.loadBrief<Report>(d, d) : none<Report>()),
    topics: MONEY_TOPICS,
    pollMs: 60_000,
  });
  // Вчера меняется редко (поздно закрытая сессия) — перечитать раз в 10 минут
  const repY = createLiveQuery({
    source: () => [showMoney(), today()] as const,
    fetch: ([on, d]) => (on ? reportsApi.loadBrief<Report>(addDays(d, -1), addDays(d, -1)) : none<Report>()),
    pollMs: 600_000,
    refreshMs: 600_000,
  });
  const act = createLiveQuery({ fetch: () => reportsApi.loadActivity<{ rows: ActivityItem[] }>(), topics: MONEY_TOPICS, pollMs: 20_000 });
  const calls = createLiveQuery({ source: seeDebts, fetch: (on) => (on ? debtsApi.listCalls<{ rows: CallRow[] }>() : none<{ rows: CallRow[] }>()), topics: ['debts', 'customers'], pollMs: 120_000, key: 'customerId' });
  const ann = createLiveQuery({ fetch: () => pultApi.listAnnouncements<{ rows: Announcement[] }>(), topics: ['announcements'], pollMs: 120_000 });
  // Номер смены — отдельно: сводка обновляется часто, а записку перечитываем, только когда сменилась смена
  const shiftId = createMemo(() => sm()?.shift?.id ?? null);
  const ho = createLiveQuery({ source: () => [withShifts(), shiftId()] as const, fetch: ([on]) => (on ? shiftApi.getHandover<Handover>() : none<Handover>()), topics: HANDOVER_TOPICS });
  const refreshAll = async () => {
    setRefreshKey((k) => k + 1);
    await Promise.all([rep.refresh(), act.refresh(), calls.refresh(), ann.refresh()]);
  };
  usePageRefresh(refreshAll);

  const shift = () => sm()?.shift ?? null;

  // Контекст частей модулей: живой — часть читает props.now, props.refreshKey и т. д.
  const ctx: PultCtx = {
    get now() {
      return now();
    },
    get desktop() {
      return desktop();
    },
    get window() {
      return win();
    },
    get refreshKey() {
      return refreshKey();
    },
    open: (target, id) => {
      if (!desktop()) setTab('main');
      setRequest({ target, id, n: Date.now() });
    },
    get request() {
      return request();
    },
    requestHandled: () => setRequest(null),
  };
  const alerts = createMemo(() =>
    buildAlerts({
      summary: sm(),
      extra: [
        ...parts().flatMap((x) => (shown(x.p.alerts, x.on) ? (modAlerts[x.key] ?? []) : [])),
        ...((qrUnused.data() ?? []).length > 0
          ? [
              {
                id: 'qr-unused',
                tone: 'warning' as const,
                title: `Оплачено по QR, но не проведено: ${qrUnused.data()!.length}`,
                sub: `на ${formatUZS(qrUnused.data()!.reduce((sum, x) => sum + x.amount, 0))} — проведите или верните гостю`,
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
    }).filter((a) => a.id !== 'shift'),
  );
  const urgent = () => alerts().filter((a) => a.tone === 'danger').length;

  const hours = createMemo(() => {
    const out: number[] = [];
    for (let t = win().from; t < win().to; t += 3600000) out.push(new Date(t).getHours());
    return out;
  });
  const nowHour = () => new Date(now()).getHours();
  const todayByHour = () => rep.data()?.byHour ?? [];
  const ydayByHour = () => repY.data()?.byHour ?? null;
  const elapsedIdx = () => hours().indexOf(nowHour());
  const delta = () => {
    const yd = ydayByHour();
    const idx = elapsedIdx();
    if (!yd || idx < 0) return null;
    const y = new Map(yd.map((h) => [h.hour, h.revenue]));
    const frac = new Date(now()).getMinutes() / 60;
    const ySoFar = hours().slice(0, idx).reduce((s, h) => s + (y.get(h) ?? 0), 0) + (y.get(nowHour()) ?? 0) * frac;
    const tSoFar = todayByHour().reduce((s, h) => s + h.revenue, 0);
    return ySoFar > 0 ? Math.round((tSoFar / ySoFar - 1) * 100) : null;
  };

  const kpis = () => (
    <PultKpis
      showMoney={showMoney()}
      sells={sells()}
      delta={delta()}
      shift={shift()}
      hours={hours()}
      elapsedIdx={elapsedIdx()}
      todayByHour={todayByHour()}
      sm={sm()}
      withShifts={withShifts()}
      modules={(i) => <For each={parts().filter((x) => shown(x.p.kpis, x.on))}>{(x) => <ScreenPart load={x.p.kpis!.load} props={mergeProps(ctx, { i })} />}</For>}
    />
  );

  // Главная панель модуля (зал клуба) и панели модулей
  const board = () => <Show when={main()}>{(m) => <ScreenPart load={m().p.main!.load} props={ctx} />}</Show>;
  const mainTab = () => main()?.p.main?.tab(sm() ?? null);
  const panelsOf = (slot: 'top' | 'lower') =>
    createMemo(() =>
      parts()
        .flatMap((x) => (x.p.panels ?? []).filter((pp) => pp.slot === slot && shown(pp, x.on)))
        .sort((a, b) => a.order - b.order),
    );
  const topList = panelsOf('top');
  const lowerList = panelsOf('lower');
  const panels = (list: () => NonNullable<PultScreen['panels']>) => (
    <For each={list()}>{(pp) => <ScreenPart load={pp.load} props={ctx} />}</For>
  );
  const top = () => <Show when={topList().length > 0}>{panels(topList)}</Show>;
  // Источники пунктов «Требует внимания»: ничего не рисуют, а сообщают пункты
  const alertSources = (
    <For each={parts().filter((x) => shown(x.p.alerts, x.on))}>
      {(x) => <ScreenPart load={x.p.alerts!.load} props={mergeProps(ctx, { report: (items: AlertItem[]) => setModAlerts(x.key, items) })} />}
    </For>
  );

  const attention = () => (
    <Panel title="Требует внимания" icon="alert" i={3}>
      <AttentionList items={alerts()} />
    </Panel>
  );
  const annRows = () => ann.data()?.rows ?? null;
  const canAnnounce = () => can('settings.manage');
  const hasAnnouncements = () => canAnnounce() || (annRows()?.length ?? 0) > 0;
  const announcements = () => (
    <Show when={hasAnnouncements()}>
      <Panel title="Объявления" icon="bell" i={2}>
        <Announcements rows={annRows()} canManage={canAnnounce()} />
      </Panel>
    </Show>
  );
  const team = () => (
    <Show when={withShifts()}>
      <Panel
        title="Смена"
        icon="shift"
        i={3}
        actions={
          <Button tone="ghost" size="sm" onClick={() => navigate('/shift')}>
            Касса
          </Button>
        }
      >
        <ShiftTeam shift={shift()} handover={ho.data()} activity={act.data()?.rows ?? null} />
      </Panel>
    </Show>
  );
  const activityPanel = (cls = '') => (
    <Panel
      class={cls}
      title="Только что"
      icon="history"
      i={4}
      actions={
        can('audit.view') ? (
          <Button tone="ghost" size="sm" onClick={() => navigate('/audit')}>
            Журнал
          </Button>
        ) : undefined
      }
    >
      <ActivityFeed rows={act.data()?.rows ?? null} />
    </Panel>
  );

  // Продаж по часам ещё нет ни сегодня, ни вчера — вместо пустого графика одна строка
  const hasHourly = () => todayByHour().some((h) => h.revenue > 0) || (ydayByHour() ?? []).some((h) => h.revenue > 0);
  const lower = () => (
    <div class="flex flex-col gap-3.5">
      {panels(lowerList)}
      {/* Панели разной высоты встают колонками без дыр (на компьютере) */}
      <div class="flex flex-col gap-3.5 [&>[data-slot=card]]:m-0 lg:block lg:columns-[3_320px] lg:gap-x-3.5 lg:[&>[data-slot=card]]:mb-3.5 lg:[&>[data-slot=card]]:break-inside-avoid">
        <Show when={desktop()}>{team()}</Show>
        <Show when={desktop() && hasAnnouncements()}>{activityPanel()}</Show>
        <Show when={showMoney() && sells() && rep.data()}>
          <Panel
            title="Деньги сегодня"
            icon="cash"
            i={6}
            actions={
              <Button tone="ghost" size="sm" onClick={() => navigate('/reports')}>
                Отчёт
              </Button>
            }
          >
            <MoneyToday r={rep.data()!} />
          </Panel>
          <Panel
            title="Выручка по часам"
            icon="chart"
            i={7}
            actions={
              hasHourly() ? (
                <span class={legend}>
                  <span>
                    <i class="inline-block size-3 rounded-[4px] bg-primary" />
                    сегодня
                  </span>
                  <Show when={ydayByHour()}>
                    <span>
                      <i class="inline-block h-[3px] w-3 rounded-[2px] bg-money-debt" />
                      вчера
                    </span>
                  </Show>
                </span>
              ) : undefined
            }
          >
            <Show when={hasHourly()} fallback={<div class={calm}>Продаж по часам пока нет — график появится с первой оплатой.</div>}>
              <HourlyChart today={todayByHour()} yesterday={ydayByHour()} hours={hours()} nowHour={nowHour()} />
            </Show>
          </Panel>
        </Show>
        <Show when={seeDebts() && sm()}>
          <Panel
            title="Долги"
            icon="debt"
            i={8}
            actions={
              <Button tone="ghost" size="sm" onClick={() => navigate('/debtors')}>
                Должники
              </Button>
            }
          >
            <DebtsPanel sm={sm()!} calls={calls.data()?.rows ?? null} canApprove={can('debts.approve')} />
          </Panel>
        </Show>
        <Show when={withBar() && showMoney() && rep.data()}>
          <Panel
            title={terms().barToday}
            icon={user()?.industry === 'shop' ? 'store' : 'cup'}
            i={9}
            actions={
              <Button tone="ghost" size="sm" onClick={() => navigate('/bar')}>
                {terms().bar}
              </Button>
            }
          >
            <BarToday top={rep.data()!.topProducts} lowStock={sm()?.lowStock ?? 0} />
          </Panel>
        </Show>
      </div>
    </div>
  );

  const shiftBanner = () => (
    <Show when={sm() && withShifts() && !shift() && can('shift.open')}>
      <div class="flex min-h-[var(--tap)] w-full items-center gap-3 rounded-lg border border-[rgba(79,140,255,0.35)] bg-[var(--accent-soft)] px-3.5 py-3 text-left text-primary">
        <Icon name="shift" size={24} />
        <span class="min-w-0 flex-1 text-foreground">
          <b>Смена не открыта.</b> Старт сессий и продажи недоступны.
        </span>
        <Button tone="primary" size="sm" onClick={() => setOpenShift(true)}>
          Открыть смену
        </Button>
      </div>
    </Show>
  );
  const quickPos = () => (
    <Show when={withBar() && can('bar.sell')}>
      <QuickPos onSold={() => setRefreshKey((k) => k + 1)} />
    </Show>
  );

  const tabItems = (): Array<{ value: Tab; label: JSX.Element }> => [
    ...(hasMain() && mainTab()
      ? [
          {
            value: 'main' as const,
            label: (
              <>
                {mainTab()!.label}{' '}
                <Show when={mainTab()!.count}>
                  <span class="text-[12px] text-muted-foreground tabular-nums">{mainTab()!.count}</span>
                </Show>
              </>
            ),
          },
        ]
      : []),
    {
      value: 'alerts' as const,
      label: (
        <>
          Важное
          <Show when={alerts().length + (annRows()?.length ?? 0) > 0}>
            <span class={cn('h-5 min-w-5 rounded-[99px] px-1.5 text-[11px] leading-5 font-extrabold text-[#0b0f15] in-data-[theme=light]:text-white', urgent() ? 'bg-money-out' : 'bg-money-debt')}>
              {alerts().length + (annRows()?.length ?? 0)}
            </span>
          </Show>
        </>
      ),
    },
    { value: 'today' as const, label: 'Сегодня' },
  ];

  return (
    <div class="flex flex-col gap-3.5 [&_.toolbar]:mb-0">
      <Toolbar
        updatedAt={act.updatedAt()}
        onRefresh={async () => {
          await Promise.all([refreshAll(), refreshSummary()]);
        }}
      />
      {alertSources}
      <Show when={payCfg.data()?.test}>
        <Alert variant="warning">Тестовая оплата включена: гость может нажать «оплачено», деньги при этом не списываются. Выключится сама через сутки или в Настройки → Оплата и чеки.</Alert>
      </Show>
      {shiftBanner()}

      <Show
        when={desktop()}
        fallback={
          <Tabs
            value={tab()}
            onChange={(v) => setTab(v as Tab)}
            items={tabItems()}
            class="contents"
            listLabel="Пульт"
            contentClass={(v) => (v === 'main' ? 'contents' : 'flex flex-col gap-2.5')}
          >
            {(v) => (
              <Show when={v === 'main'} fallback={
                <Show
                  when={v === 'alerts'}
                  fallback={
                    <>
                      {kpis()}
                      {lower()}
                      <Show when={!hasMain()}>{quickPos()}</Show>
                    </>
                  }
                >
                  {top()}
                  {announcements()}
                  {attention()}
                  {team()}
                  {activityPanel()}
                </Show>
              }>
                {board()}
                {quickPos()}
              </Show>
            )}
          </Tabs>
        }
      >
        {kpis()}
        {top()}
        <div class={cn('grid items-start gap-3.5', hasMain() ? 'grid-cols-[minmax(0,1fr)_340px] lg:max-xl:grid-cols-[minmax(0,1fr)]' : 'grid-cols-[repeat(auto-fit,minmax(320px,1fr))]')}>
          {board()}
          <aside class={cn('min-w-0 flex-col gap-3.5', hasMain() ? 'flex lg:max-xl:grid lg:max-xl:grid-cols-2' : 'contents')}>
            {announcements()}
            {attention()}
            <Show when={!hasAnnouncements()}>{activityPanel()}</Show>
          </aside>
        </div>
        {lower()}
        {quickPos()}
      </Show>

      <Show when={openShift()}>
        <OpenShiftSheet
          onClose={() => setOpenShift(false)}
          onDone={() => {
            setOpenShift(false);
            void refreshSummary();
          }}
        />
      </Show>
    </div>
  );
}
