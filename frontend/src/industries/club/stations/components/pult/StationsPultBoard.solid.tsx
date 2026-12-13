/** @jsxImportSource solid-js */
import { createEffect, createMemo, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import type { PultCtx } from '../../../../../shared/screens';
import { panelActions, panelHead, panelTitle, rise } from '../../../../../core/pult/pult.classes';
import { useAuth } from '../../../../../solid/shared/auth';
import { createLiveQuery, createStoredSignal } from '../../../../../solid/shared/hooks';
import { useNavigate } from '../../../../../solid/shared/router';
import { Icon } from '../../../../../solid/shared/icons.solid';
import { Card } from '../../../../../solid/components/ui/parts.solid';
import { Button, Chips, EmptyState, ErrorState, Segmented, SkeletonGrid } from '../../../../../solid/shared/ui';
import type { FloorPlan } from '../../../plan/plan.types';
import * as planApi from '../../../plan/plan.api';
import type { Station } from '../../stations.types';
import { stationsGrid } from '../../stations.classes';
import { SESSION_TOPICS } from '../SessionSheet.solid';
import StationBoard from '../StationBoard.solid';
import * as stationsApi from '../../stations.api';

type View = 'auto' | 'map' | 'cards';

/**
 * Пульт: живой зал — карта или карточки (как StationsPultBoard.tsx); точку можно открыть из «Требует внимания».
 * Часть на Solid внутри пульта на React (мост islandOf): та же доска и те же окна, что на странице «Столы».
 * Живые данные: старт, оплата и перенос на другой кассе видны сразу (раньше — общий опрос раз в 10 секунд).
 */
export default function StationsPultBoard(props: PultCtx) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const st = createLiveQuery({ fetch: () => stationsApi.listStations<Station[]>(), topics: SESSION_TOPICS, pollMs: 10000 });
  const planQ = createLiveQuery({ fetch: () => planApi.loadPlan<FloorPlan>(), topics: ['plan', 'stations'], pollMs: 60000 });
  const [viewPref, setView] = createStoredSignal<View>('tillo.stations.view', 'auto');
  const [floorPref, setFloor] = createStoredSignal<number>('tillo.stations.floor', 0);
  createEffect(
    on(
      () => props.refreshKey,
      (k) => {
        if (k) {
          void st.refresh();
          void planQ.refresh();
        }
      },
      { defer: true },
    ),
  );

  const stations = createMemo(() => (st.data() ?? []).filter((s) => s.isActive));
  const ordered = () => [...stations().filter((s) => s.activeSession), ...stations().filter((s) => !s.activeSession)];
  const busyCount = () => stations().filter((s) => s.activeSession).length;
  const plan = () => planQ.data();
  const placements = createMemo(() => {
    const ids = new Set(stations().map((s) => s.id));
    return (plan()?.placements ?? []).filter((p) => ids.has(p.stationId));
  });
  const view = (): 'map' | 'cards' => (viewPref() === 'auto' ? (props.desktop && placements().length > 0 ? 'map' : 'cards') : (viewPref() as 'map' | 'cards'));
  const floor = () => plan()?.floors.find((f) => f.id === floorPref()) ?? plan()?.floors[0];
  const mapOn = () => view() === 'map' && !!floor() && placements().length > 0;
  const floorCount = (fid: number) => {
    const ids = placements()
      .filter((p) => p.floorId === fid)
      .map((p) => p.stationId);
    const xs = stations().filter((s) => ids.includes(s.id));
    return `${xs.filter((s) => s.activeSession).length}/${xs.length}`;
  };
  const openReq = () => (props.request?.target === 'station' ? { stationId: props.request.id, n: props.request.n } : null);
  const mapPlacements = createMemo(() => placements().filter((p) => p.floorId === floor()?.id));
  const placedIds = createMemo(() => new Set(placements().map((p) => p.stationId)));

  return (
    <Card as="section" class={cn('flex min-w-0 flex-col gap-3', rise)} style={{ '--i': 2 }}>
      <div class={panelHead}>
        <h2 class={panelTitle}>
          <Icon name="grid" size={16} />
          Зал
          <span class="text-muted-foreground text-[12px] font-semibold tracking-normal normal-case">
            {busyCount()} из {stations().length} заняты
          </span>
        </h2>
        {/* min-w-0/max-w-full: ряд этажей прокручивается внутри карточки, а не вылезает за неё */}
        <div class={cn(panelActions, 'max-w-full min-w-0')}>
          <Show when={mapOn() && plan()!.floors.length > 1}>
            <Chips scroll class="max-w-full min-w-0" value={floor()!.id} onChange={setFloor} options={plan()!.floors.map((f) => ({ value: f.id, label: `${f.name} · ${floorCount(f.id)}` }))} />
          </Show>
          <Show when={placements().length > 0}>
            <Segmented
              value={view()}
              onChange={(v) => setView(v)}
              options={[
                { value: 'map', label: 'Карта' },
                { value: 'cards', label: 'Карточки' },
              ]}
            />
          </Show>
        </div>
      </div>
      <Show when={st.error()}>
        <ErrorState message={st.error()} onRetry={() => void st.refresh()} />
      </Show>
      <Show when={st.data() || st.error()} fallback={<SkeletonGrid count={4} class={stationsGrid} />}>
        <Show
          when={stations().length > 0}
          fallback={
            <EmptyState
              icon="grid"
              title="Точек пока нет"
              text="Добавьте столы и приставки в настройках."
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
          <StationBoard
            stations={mapOn() ? stations() : ordered()}
            allStations={st.data() ?? []}
            reload={() => st.refresh()}
            compact
            openRequest={openReq()}
            onOpenHandled={() => props.requestHandled()}
            map={mapOn() ? { floor: floor()!, placements: mapPlacements(), placedIds: placedIds(), mode: 'live' } : null}
          />
        </Show>
      </Show>
    </Card>
  );
}
