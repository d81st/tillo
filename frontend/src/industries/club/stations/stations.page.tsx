import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth';
import { useMediaQuery, usePolling, useStoredState } from '../../../shared/hooks';
import { usePageRefresh, useSummary } from '../../../shared/summary';
import { Button, Chips, EmptyState, ErrorState, Segmented, SkeletonGrid, Toolbar } from '../../../shared/ui';
import type { FloorPlan } from '../../../core/plan';
import type { Report } from '../../../core/reports';
import type { Station } from './stations.types';
import StationBoard from './components/StationBoard';
import { stationsGrid } from './components/StationCard';
import type { MapMode } from '../../../core/plan';
import { addDays, todayISO, zoneLabel } from '../../../shared/format';
import { planApi } from '../../../core/plan';
import { reportsApi } from '../../../core/reports';
import { MembershipsSheet } from '../memberships';
import * as stationsApi from './stations.api';

/** 'all' или название зоны (пустая строка — точки без зоны) */
type Seg = string;
const ALL = '\u0000all';
type View = 'auto' | 'map' | 'cards';

/**
 * Столы: живая карта зала (на компьютере — по умолчанию, если план нарисован) или карточки.
 * На карте этажи вместо зон; владелец может посмотреть, какие столы зарабатывают больше.
 */
export default function StationsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { refresh: refreshSummary } = useSummary();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [seg, setSeg] = useStoredState<Seg>('tillo.stations.zone', ALL);
  const [viewPref, setView] = useStoredState<View>('tillo.stations.view', 'auto');
  const [floorPref, setFloor] = useStoredState<number>('tillo.stations.floor', 0);
  const [mode, setMode] = useStoredState<MapMode>('tillo.stations.mapmode', 'live');
  const st = usePolling(() => stationsApi.listStations<Station[]>(), 10000);
  const planQ = usePolling(() => planApi.loadPlan<FloorPlan>(), 60000);
  const canHeat = can('reports.view');
  const heatOn = mode === 'heat' && canHeat;
  const heatQ = usePolling(
    () => (heatOn ? reportsApi.loadReport<Report>(addDays(todayISO(), -6), todayISO()) : Promise.resolve(null)),
    heatOn ? 300000 : 0,
    [heatOn],
  );
  usePageRefresh(async () => {
    await Promise.all([st.refresh(), planQ.refresh()]);
  });

  const stations = (st.data ?? []).filter((s) => s.isActive);
  const plan = planQ.data;
  const activeIds = new Set(stations.map((s) => s.id));
  const placements = (plan?.placements ?? []).filter((p) => activeIds.has(p.stationId));
  const hasPlan = !!plan && plan.floors.length > 0;
  const view: 'map' | 'cards' = viewPref === 'auto' ? (desktop && placements.length > 0 ? 'map' : 'cards') : viewPref;

  const zones = [...new Set(stations.map((s) => s.zone))];
  const count = (xs: Station[]) => `${xs.filter((s) => s.activeSession).length}/${xs.length}`;
  const current: Seg = seg !== ALL && !zones.includes(seg) ? ALL : seg;
  const shown = current === ALL ? stations : stations.filter((s) => s.zone === current);

  const floor = plan?.floors.find((f) => f.id === floorPref) ?? plan?.floors[0];
  const floorStations = (fid: number) => stations.filter((s) => placements.some((p) => p.stationId === s.id && p.floorId === fid));
  const heat = heatQ.data ? Object.fromEntries(heatQ.data.byStation.map((b) => [b.stationId, b.revenue])) : null;

  const toPlanEditor = () => navigate('/settings?tab=plan');
  // Из быстрого поиска: /stations?open=ID — открыть окно этой точки
  const [params, setParams] = useSearchParams();
  const [openReq, setOpenReq] = useState<{ stationId: number; n: number } | null>(null);
  const [memberships, setMemberships] = useState(false);
  useEffect(() => {
    const id = Number(params.get('open'));
    if (Number.isInteger(id) && id > 0 && st.data) {
      setOpenReq({ stationId: id, n: Date.now() });
      setParams({}, { replace: true });
    }
  }, [params, setParams, st.data]);

  return (
    <div>
      <Toolbar updatedAt={st.updatedAt} onRefresh={async () => { await Promise.all([st.refresh(), planQ.refresh(), refreshSummary()]); }}>
        <Segmented
          value={view}
          onChange={(v) => setView(v)}
          options={[
            { value: 'map', label: 'Карта' },
            { value: 'cards', label: 'Карточки' },
          ]}
        />
        {(can('session.close') || can('reports.view')) && (
          <Button tone="secondary" size="sm" icon="wallet" onClick={() => setMemberships(true)}>
            Абонементы
          </Button>
        )}
        {can('stations.manage') && (
          <Button tone="secondary" size="sm" icon="settings" onClick={() => navigate('/settings?tab=stations')}>
            Точки
          </Button>
        )}
      </Toolbar>

      {view === 'cards' && zones.length > 1 && (
        <div className="mb-3">
          <Chips scroll
            value={current}
            onChange={setSeg}
            options={[{ value: ALL, label: 'Все' }, ...zones.map((z) => ({ value: z, label: zoneLabel(z) }))].map((o) => ({
              ...o,
              label: `${o.label} · ${count(o.value === ALL ? stations : stations.filter((s) => s.zone === o.value))}`,
            }))}
          />
        </div>
      )}
      {view === 'map' && hasPlan && floor && (
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          {plan!.floors.length > 1 && (
            <Chips scroll
              className="max-w-full min-w-0"
              value={floor.id}
              onChange={setFloor}
              options={plan!.floors.map((f) => ({ value: f.id, label: `${f.name} · ${count(floorStations(f.id))}` }))}
            />
          )}
          <span className="min-w-0 flex-1" />
          {canHeat && (
            <Segmented
              value={heatOn ? 'heat' : 'live'}
              onChange={(v) => setMode(v)}
              options={[
                { value: 'live', label: 'Сейчас' },
                { value: 'heat', label: 'Выручка 7 дней' },
              ]}
            />
          )}
          {can('stations.manage') && (
            <Button tone="ghost" size="sm" icon="edit" onClick={toPlanEditor}>
              План
            </Button>
          )}
        </div>
      )}

      {st.error && <ErrorState message={st.error} onRetry={st.refresh} />}
      {st.loading && !st.data ? (
        <SkeletonGrid count={6} className={stationsGrid} />
      ) : stations.length === 0 ? (
        <EmptyState
          icon="grid"
          title="Точек нет"
          text="Добавьте столы и приставки в настройках — здесь появится живая сетка с таймерами."
          action={can('stations.manage') ? <Button tone="primary" onClick={() => navigate('/settings?tab=stations')}>Добавить точку</Button> : undefined}
        />
      ) : view === 'map' && planQ.loading && !plan ? (
        <SkeletonGrid count={2} />
      ) : view === 'map' && (!hasPlan || !floor) ? (
        <>
          <EmptyState
            icon="map"
            title="План зала ещё не нарисован"
            text={
              can('stations.manage')
                ? 'Нарисуйте этажи и комнаты и расставьте столы — тогда здесь будет живая карта клуба.'
                : 'Владелец рисует план в настройках. Пока работайте с карточками.'
            }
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
        </>
      ) : view === 'map' && floor ? (
        <StationBoard
          stations={stations}
          allStations={st.data ?? []}
          reload={st.refresh}
          compact
          openRequest={openReq}
          onOpenHandled={() => setOpenReq(null)}
          map={{
            floor,
            placements: placements.filter((p) => p.floorId === floor.id),
            placedIds: new Set(placements.map((p) => p.stationId)),
            mode: heatOn ? 'heat' : 'live',
            heat,
          }}
        />
      ) : (
        <StationBoard stations={stations.some((x) => x.id === openReq?.stationId) ? stations : shown} allStations={st.data ?? []} reload={st.refresh} openRequest={openReq} onOpenHandled={() => setOpenReq(null)} />
      )}
      {memberships && <MembershipsSheet onClose={() => setMemberships(false)} />}
    </div>
  );
}
