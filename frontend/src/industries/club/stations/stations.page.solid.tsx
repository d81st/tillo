/** @jsxImportSource solid-js */
import { createEffect, createMemo, createSignal, Show } from 'solid-js';
import { addDays, todayISO, zoneLabel } from '../../../shared/format';
import * as reportsApi from '../../../core/reports/reports.api';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery, createMediaQuery, createStoredSignal } from '../../../solid/shared/hooks';
import { useLocation, useNavigate } from '../../../solid/shared/router';
import { usePageRefresh, useSummaryRefresh } from '../../../solid/shared/summary';
import { Button, Chips, EmptyState, ErrorState, Segmented, SkeletonGrid, Toolbar } from '../../../solid/shared/ui';
import type { MapMode } from '../plan/components/FloorPlanLive.solid';
import type { FloorPlan } from '../plan/plan.types';
import * as planApi from '../plan/plan.api';
import MembershipsSheet from '../memberships/components/MembershipsSheet.solid';
import type { ClubReport } from './stations.report';
import type { Station } from './stations.types';
import { stationsGrid } from './stations.classes';
import { SESSION_TOPICS } from './components/SessionSheet.solid';
import StationBoard from './components/StationBoard.solid';
import * as stationsApi from './stations.api';

/** 'all' или название зоны (пустая строка — точки без зоны) */
const ALL = '\u0000all';
type View = 'auto' | 'map' | 'cards';

/**
 * Столы (как stations.page.tsx): живая карта зала (на компьютере — по умолчанию, если план нарисован) или карточки по зонам;
 * владелец может посмотреть, какие столы зарабатывают больше (выручка 7 дней).
 *
 * Живые данные (темы sessions, stations, sales, plan): старт, пауза, оплата, перенос и снек на другой кассе или на пульте —
 * видны сразу, а не через 10 секунд; план зала, перерисованный в настройках, — тоже. Таймеры идут на экране сами.
 * Опрос остался только запасным, пока живой канал оборван.
 */
export default function StationsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const refreshSummary = useSummaryRefresh();
  const desktop = createMediaQuery('(min-width: 1024px)');
  const [seg, setSeg] = createStoredSignal<string>('tillo.stations.zone', ALL);
  const [viewPref, setView] = createStoredSignal<View>('tillo.stations.view', 'auto');
  const [floorPref, setFloor] = createStoredSignal<number>('tillo.stations.floor', 0);
  const [mode, setMode] = createStoredSignal<MapMode>('tillo.stations.mapmode', 'live');
  const st = createLiveQuery({ fetch: () => stationsApi.listStations<Station[]>(), topics: SESSION_TOPICS, pollMs: 10000 });
  const planQ = createLiveQuery({ fetch: () => planApi.loadPlan<FloorPlan>(), topics: ['plan', 'stations'], pollMs: 60000 });
  const canHeat = () => can('reports.view');
  const heatOn = () => mode() === 'heat' && canHeat();
  const heatQ = createLiveQuery({
    source: heatOn,
    fetch: (on) => (on ? reportsApi.loadReport<ClubReport>(addDays(todayISO(), -6), todayISO()) : Promise.resolve(null)),
    topics: ['sessions'],
    pollMs: 300000,
  });
  usePageRefresh(async () => {
    await Promise.all([st.refresh(), planQ.refresh()]);
  });

  const stations = createMemo(() => (st.data() ?? []).filter((s) => s.isActive));
  const plan = () => planQ.data();
  const placements = createMemo(() => {
    const ids = new Set(stations().map((s) => s.id));
    return (plan()?.placements ?? []).filter((p) => ids.has(p.stationId));
  });
  const hasPlan = () => !!plan() && plan()!.floors.length > 0;
  const view = (): 'map' | 'cards' => (viewPref() === 'auto' ? (desktop() && placements().length > 0 ? 'map' : 'cards') : (viewPref() as 'map' | 'cards'));

  const zones = () => [...new Set(stations().map((s) => s.zone))];
  const count = (xs: Station[]) => `${xs.filter((s) => s.activeSession).length}/${xs.length}`;
  const current = () => (seg() !== ALL && !zones().includes(seg()) ? ALL : seg());
  const shown = () => (current() === ALL ? stations() : stations().filter((s) => s.zone === current()));

  const floor = () => plan()?.floors.find((f) => f.id === floorPref()) ?? plan()?.floors[0];
  const floorStations = (fid: number) => stations().filter((s) => placements().some((p) => p.stationId === s.id && p.floorId === fid));
  const heat = () => (heatQ.data() ? Object.fromEntries(heatQ.data()!.byStation.map((b) => [b.stationId, b.revenue])) : null);

  const toPlanEditor = () => navigate('/settings?tab=plan');
  // Из быстрого поиска: /stations?open=ID — открыть окно этой точки
  const [openReq, setOpenReq] = createSignal<{ stationId: number; n: number } | null>(null);
  const [memberships, setMemberships] = createSignal(false);
  createEffect(() => {
    const id = Number(new URLSearchParams(location().search).get('open'));
    if (Number.isInteger(id) && id > 0 && st.data()) {
      setOpenReq({ stationId: id, n: Date.now() });
      navigate(location().pathname, { replace: true });
    }
  });

  const mapPlacements = createMemo(() => placements().filter((p) => p.floorId === floor()?.id));
  const placedIds = createMemo(() => new Set(placements().map((p) => p.stationId)));

  return (
    <div>
      <Toolbar
        updatedAt={st.updatedAt()}
        onRefresh={async () => {
          await Promise.all([st.refresh(), planQ.refresh(), refreshSummary()]);
        }}
      >
        <Segmented
          value={view()}
          onChange={(v) => setView(v)}
          options={[
            { value: 'map', label: 'Карта' },
            { value: 'cards', label: 'Карточки' },
          ]}
        />
        <Show when={can('session.close') || can('reports.view')}>
          <Button tone="secondary" size="sm" icon="wallet" onClick={() => setMemberships(true)}>
            Абонементы
          </Button>
        </Show>
        <Show when={can('stations.manage')}>
          <Button tone="secondary" size="sm" icon="settings" onClick={() => navigate('/settings?tab=stations')}>
            Точки
          </Button>
        </Show>
      </Toolbar>

      <Show when={view() === 'cards' && zones().length > 1}>
        <div class="mb-3">
          <Chips
            scroll
            value={current()}
            onChange={setSeg}
            options={[{ value: ALL, label: 'Все' }, ...zones().map((z) => ({ value: z, label: zoneLabel(z) }))].map((o) => ({
              ...o,
              label: `${o.label} · ${count(o.value === ALL ? stations() : stations().filter((s) => s.zone === o.value))}`,
            }))}
          />
        </div>
      </Show>
      <Show when={view() === 'map' && hasPlan() && floor()}>
        <div class="mb-3 flex flex-wrap items-center gap-2.5">
          <Show when={plan()!.floors.length > 1}>
            <Chips scroll class="max-w-full min-w-0" value={floor()!.id} onChange={setFloor} options={plan()!.floors.map((f) => ({ value: f.id, label: `${f.name} · ${count(floorStations(f.id))}` }))} />
          </Show>
          <span class="min-w-0 flex-1" />
          <Show when={canHeat()}>
            <Segmented
              value={heatOn() ? 'heat' : 'live'}
              onChange={(v) => setMode(v)}
              options={[
                { value: 'live', label: 'Сейчас' },
                { value: 'heat', label: 'Выручка 7 дней' },
              ]}
            />
          </Show>
          <Show when={can('stations.manage')}>
            <Button tone="ghost" size="sm" icon="edit" onClick={toPlanEditor}>
              План
            </Button>
          </Show>
        </div>
      </Show>

      <Show when={st.error()}>
        <ErrorState message={st.error()} onRetry={() => void st.refresh()} />
      </Show>
      <Show when={!(st.loading() && !st.data())} fallback={<SkeletonGrid count={6} class={stationsGrid} />}>
        <Show
          when={stations().length > 0}
          fallback={
            <EmptyState
              icon="grid"
              title="Точек нет"
              text="Добавьте столы и приставки в настройках — здесь появится живая сетка с таймерами."
              action={
                can('stations.manage') ? (
                  <Button tone="primary" onClick={() => navigate('/settings?tab=stations')}>
                    Добавить точку
                  </Button>
                ) : undefined
              }
            />
          }
        >
          <Show
            when={view() === 'map'}
            fallback={
              <StationBoard
                stations={stations().some((x) => x.id === openReq()?.stationId) ? stations() : shown()}
                allStations={st.data() ?? []}
                reload={() => st.refresh()}
                openRequest={openReq()}
                onOpenHandled={() => setOpenReq(null)}
              />
            }
          >
            <Show when={!(planQ.loading() && !plan())} fallback={<SkeletonGrid count={2} />}>
              <Show
                when={hasPlan() && floor()}
                fallback={
                  <EmptyState
                    icon="map"
                    title="План зала ещё не нарисован"
                    text={can('stations.manage') ? 'Нарисуйте этажи и комнаты и расставьте столы — тогда здесь будет живая карта клуба.' : 'Владелец рисует план в настройках. Пока работайте с карточками.'}
                    action={
                      can('stations.manage') ? (
                        <Button tone="primary" icon="map" onClick={toPlanEditor}>
                          Нарисовать план
                        </Button>
                      ) : (
                        <Button tone="secondary" onClick={() => setView('cards')}>
                          Показать карточки
                        </Button>
                      )
                    }
                  />
                }
              >
                <StationBoard
                  stations={stations()}
                  allStations={st.data() ?? []}
                  reload={() => st.refresh()}
                  compact
                  openRequest={openReq()}
                  onOpenHandled={() => setOpenReq(null)}
                  map={{ floor: floor()!, placements: mapPlacements(), placedIds: placedIds(), mode: heatOn() ? 'heat' : 'live', heat: heat() }}
                />
              </Show>
            </Show>
          </Show>
        </Show>
      </Show>
      <Show when={memberships()}>
        <MembershipsSheet onClose={() => setMemberships(false)} />
      </Show>
    </div>
  );
}
