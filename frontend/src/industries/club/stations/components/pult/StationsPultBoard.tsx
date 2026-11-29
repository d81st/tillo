import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../../shared/auth';
import { usePolling, useStoredState } from '../../../../../shared/hooks';
import { Icon } from '../../../../../shared/icons';
import type { PultCtx } from '../../../../../shared/screens';
import { Button, Chips, EmptyState, ErrorState, Segmented, SkeletonGrid } from '../../../../../shared/ui';
import { panelActions, panelHead, panelTitle, rise } from '../../../../../core/pult';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { planApi, type FloorPlan } from '../../../plan';
import { useLiveStations } from '../../stations.live';
import StationBoard from '../StationBoard';
import { stationsGrid } from '../StationCard';

type View = 'auto' | 'map' | 'cards';

/** Пульт: живой зал — карта или карточки; точку можно открыть из «Требует внимания» */
export default function StationsPultBoard({ desktop, refreshKey, request, requestHandled }: PultCtx) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const st = useLiveStations();
  const planQ = usePolling(() => planApi.loadPlan<FloorPlan>(), 60000);
  const [viewPref, setView] = useStoredState<View>('tillo.stations.view', 'auto');
  const [floorPref, setFloor] = useStoredState<number>('tillo.stations.floor', 0);
  useEffect(() => {
    if (refreshKey) {
      st.refresh();
      planQ.refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const stations = (st.data ?? []).filter((s) => s.isActive);
  const ordered = [...stations.filter((s) => s.activeSession), ...stations.filter((s) => !s.activeSession)];
  const busyCount = stations.filter((s) => s.activeSession).length;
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
  const openReq = request?.target === 'station' ? { stationId: request.id, n: request.n } : null;

  return (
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
      {!st.data && !st.error ? (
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
          onOpenHandled={requestHandled}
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
}
