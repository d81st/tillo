/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { apiEvents } from '@/shared/api';
import AddItemsSheet from '@/core/bar/components/AddItemsSheet.solid';
import { useAuth } from '@/solid/shared/auth';
import { createNow } from '@/solid/shared/hooks';
import { useSummary, useSummaryRefresh } from '@/solid/shared/summary';
import { sectionTitle, useAction, useConfirm, useToast } from '@/solid/shared/ui';
import type { PlanFloor, PlanPlacement } from '../../plan/plan.types';
import FloorPlanLive, { type MapMode } from '../../plan/components/FloorPlanLive.solid';
import { stationsGrid, stationsGridCompact } from '../stations.classes';
import type { ActiveSession, Station } from '../stations.types';
import type { BarSale, SessionDetail } from '../../sessions/sessions.types';
import PaymentSheet from './PaymentSheet.solid';
import SessionSheet from './SessionSheet.solid';
import StartSessionSheet from './StartSessionSheet.solid';
import StationCard from './StationCard.solid';
import { rpc } from '@/shared/rpc';

export interface BoardMap {
  floor: PlanFloor;
  /** Места точек этого этажа */
  placements: PlanPlacement[];
  /** Точки, у которых есть место на любом этаже: остальные показываем карточками под картой */
  placedIds: Set<number>;
  mode: MapMode;
  heat?: Record<number, number> | null;
}

/** Сессия из хранилища списка — отдельной копией: у окна своё живое хранилище */
const copy = <T,>(x: T): T => structuredClone(unwrap(x));

/**
 * Сетка точек или живая карта зала + все окна сессии: старт, экран сессии, оплата, бар на стол (как StationBoard.tsx).
 * Таймер идёт каждую секунду, только пока хоть на одной точке идёт время; меняются только цифры — карточки остаются
 * теми же (фокус и наведение не сбиваются). Конфликт (стол уже заняли на другом устройстве) — данные перечитываются.
 */
export default function StationBoard(props: {
  stations: Station[];
  allStations: Station[];
  reload: () => Promise<void> | void;
  compact?: boolean;
  map?: BoardMap | null;
  /** Открыть точку снаружи (быстрый поиск, «Требует внимания» на пульте) */
  openRequest?: { stationId: number; n: number } | null;
  onOpenHandled?: () => void;
}) {
  // Секундный тик — только пока хоть на одной точке идёт время; иначе раз в 30 секунд (брони, простой)
  const fast = createNow(1000);
  const slow = createNow(30000);
  const busy = () => props.stations.some((s) => s.activeSession);
  const now = () => (busy() ? fast() : slow());
  const summary = useSummary();
  const refreshSummary = useSummaryRefresh();
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const { run } = useAction();
  const [starting, setStarting] = createSignal<Station | null>(null);
  // Окна получают сессию, которая уже есть на экране: открываются сразу, без пустого скелета на медленной связи
  const [opened, setOpened] = createSignal<ActiveSession | null>(null);
  const [paying, setPaying] = createSignal<{ id: number; name: string; seed: ActiveSession & { barSales?: BarSale[] } } | null>(null);
  const [barFor, setBarFor] = createSignal<Station | null>(null);

  const changed = () => {
    void props.reload();
    void refreshSummary();
  };

  // 409 (стол уже занят / сессия закрыта на другом устройстве) — перезагрузить данные
  const onConflict = () => changed();
  apiEvents.addEventListener('conflict', onConflict);
  onCleanup(() => apiEvents.removeEventListener('conflict', onConflict));

  const openSession = (st: Station) => {
    const a = st.activeSession;
    if (a) setOpened({ ...copy(a), stationName: a.stationName ?? st.name });
  };
  const openStation = (st: Station) => {
    if (st.activeSession) openSession(st);
    else if (can('session.start')) setStarting(copy(st));
    else toast.success(`${st.name} свободен — время запускает кассир`);
  };
  const moveSession = async (from: Station, to: Station) => {
    const a = from.activeSession;
    if (!a) return;
    const c = await confirm({
      title: `Перенести игру на «${to.name}»?`,
      message: `${a.customerName || 'Клиент'} переходит с «${from.name}» на «${to.name}». Время, бар и предоплата переедут вместе с ним.`,
      confirmText: 'Перенести',
    });
    if (!c.ok) return;
    const r = await run(() => rpc.club.sessions.move({ id: a.id, stationId: to.id }), { success: `Игра перенесена на «${to.name}»` });
    if (r) changed();
  };
  const byId = () => new Map(props.stations.map((s) => [s.id, s]));

  createEffect(
    on(
      () => props.openRequest?.n,
      () => {
        const req = props.openRequest;
        if (!req) return;
        const st = props.stations.find((s) => s.id === req.stationId);
        props.onOpenHandled?.();
        if (st) openStation(st);
      },
    ),
  );
  const gridStations = () => (props.map ? props.stations.filter((s) => !props.map!.placedIds.has(s.id)) : props.stations);

  const onPause = async (st: Station) => {
    const sess = st.activeSession;
    if (!sess) return;
    const resume = !!sess.pausedAt;
    const r = await run(() => (resume ? rpc.club.sessions.resume({ id: sess.id }) : rpc.club.sessions.pause({ id: sess.id })), { success: resume ? `${st.name}: время снова идёт` : `${st.name}: на паузе` });
    if (r) changed();
  };
  const onExtend = async (st: Station) => {
    const id = st.activeSession?.id;
    if (!id) return;
    const r = await run(() => rpc.club.sessions.extend({ id, minutes: 30 }));
    if (!r) return;
    changed();
    // Нажали по ошибке — убрать прямо из уведомления
    toast.action(`${st.name}: +30 минут`, 'Отменить', async () => {
      const u = await run(() => rpc.club.sessions.unextend({ id, minutes: 30 }), { success: `${st.name}: продление убрано` });
      if (u) changed();
    });
  };

  return (
    <>
      <Show when={props.map}>
        {(m) => (
          <FloorPlanLive
            floor={m().floor}
            placements={m().placements}
            stations={byId()}
            now={now()}
            bookings={summary()?.bookings?.upcoming ?? []}
            mode={m().mode}
            heat={m().heat}
            canMove={can('session.start') && user()?.role !== 'owner'}
            onOpen={openStation}
            onMove={moveSession}
          />
        )}
      </Show>
      <Show when={props.map && gridStations().length > 0}>
        <div class={sectionTitle}>Не на плане</div>
      </Show>
      <div class={props.compact ? stationsGridCompact : stationsGrid}>
        <For each={gridStations()}>
          {(s) => (
            <StationCard
              station={s}
              // Свободной точке хватает минутной точности (простой, бронь)
              now={s.activeSession ? now() : Math.floor(now() / 60000) * 60000}
              compact={props.compact}
              onStart={(st) => setStarting(copy(st))}
              onOpen={openSession}
              onClose={(st) => st.activeSession && setPaying({ id: st.activeSession.id, name: st.name, seed: copy(st.activeSession) })}
              onBar={(st) => setBarFor(copy(st))}
              onPause={(st) => void onPause(st)}
              onExtend={(st) => void onExtend(st)}
            />
          )}
        </For>
      </div>

      <Show when={starting()}>
        {(st) => (
          <StartSessionSheet
            station={st()}
            onClose={() => setStarting(null)}
            onDone={() => {
              setStarting(null);
              changed();
            }}
          />
        )}
      </Show>
      <Show when={opened()} keyed>
        {(o) => (
          <SessionSheet
            sessionId={o.id}
            seed={o}
            stations={props.allStations}
            onClose={() => setOpened(null)}
            onChanged={changed}
            onFinish={(s: SessionDetail) => {
              setOpened(null);
              setPaying({ id: s.id, name: s.stationName ?? '', seed: copy(s) });
            }}
          />
        )}
      </Show>
      <Show when={paying()} keyed>
        {(p) => (
          <PaymentSheet
            sessionId={p.id}
            stationName={p.name}
            seed={p.seed}
            onClose={() => setPaying(null)}
            onDone={() => {
              setPaying(null);
              changed();
            }}
          />
        )}
      </Show>
      <Show when={barFor()?.activeSession && barFor()}>
        {(b) => (
          <AddItemsSheet
            sessionId={b().activeSession!.id}
            stationName={b().name}
            onClose={() => setBarFor(null)}
            onDone={() => {
              setBarFor(null);
              changed();
            }}
          />
        )}
      </Show>
    </>
  );
}
