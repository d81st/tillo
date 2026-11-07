import { useEffect, useMemo, useRef, useState } from 'react';
import { api, apiEvents } from '../../../shared/api';
import { useNow } from '../../../shared/hooks';
import { useAuth } from '../../../shared/auth';
import { useSummary } from '../../../shared/summary';
import { useAction, useConfirm, useToast, sectionTitle } from '../../../shared/ui/index';
import type { ActiveSession, BarSale, PlanFloor, PlanPlacement, Station } from '../../../shared/types';
import FloorPlanLive, { type MapMode } from '../../plan/ui/FloorPlanLive';
import AddItemsSheet from '../../bar/ui/AddItemsSheet';
import PaymentSheet from '../../../shared/PaymentSheet';
import SessionSheet from './SessionSheet';
import StartSessionSheet from './StartSessionSheet';
import StationCard, { stationsGrid } from './StationCard';

export interface BoardMap {
  floor: PlanFloor;
  /** Места точек этого этажа */
  placements: PlanPlacement[];
  /** Точки, у которых есть место на любом этаже: остальные показываем карточками под картой */
  placedIds: Set<number>;
  mode: MapMode;
  heat?: Record<number, number> | null;
}

/** Сетка точек (или живая карта зала) + все диалоги сессии (старт, экран сессии, оплата, бар на стол) */
export default function StationBoard({
  stations,
  allStations,
  reload,
  compact,
  map,
  openRequest,
  onOpenHandled,
}: {
  stations: Station[];
  allStations: Station[];
  reload: () => Promise<void> | void;
  compact?: boolean;
  map?: BoardMap | null;
  /** Открыть точку снаружи (например, из ленты «Требует внимания» на пульте) */
  openRequest?: { stationId: number; n: number } | null;
  onOpenHandled?: () => void;
}) {
  // Секундный тик — только пока хоть на одной точке идёт время; иначе раз в 30 секунд (брони, простой)
  const now = useNow(stations.some((s) => s.activeSession) ? 1000 : 30000);
  const { summary, refresh: refreshSummary } = useSummary();
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const { run } = useAction();
  const [starting, setStarting] = useState<Station | null>(null);
  // Окна получают сессию, которая уже есть на экране: открываются сразу, без пустого скелета на медленной связи
  const [opened, setOpened] = useState<ActiveSession | null>(null);
  const [paying, setPaying] = useState<{ id: number; name: string; seed: ActiveSession & { barSales?: BarSale[] } } | null>(null);
  const [barFor, setBarFor] = useState<Station | null>(null);

  const changed = () => {
    reload();
    refreshSummary();
  };

  // 409 (стол уже занят / сессия закрыта на другом устройстве) — перезагрузить данные
  useEffect(() => {
    const onConflict = () => changed();
    apiEvents.addEventListener('conflict', onConflict);
    return () => apiEvents.removeEventListener('conflict', onConflict);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openStation = (st: Station) => {
    if (st.activeSession) setOpened({ ...st.activeSession, stationName: st.activeSession.stationName ?? st.name });
    else if (can('session.start')) setStarting(st);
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
    const r = await run(() => api(`/api/sessions/${a.id}/move`, { method: 'POST', body: { stationId: to.id } }), {
      success: `Игра перенесена на «${to.name}»`,
    });
    if (r) changed();
  };
  const byId = new Map(stations.map((s) => [s.id, s]));

  useEffect(() => {
    if (!openRequest) return;
    const st = stations.find((s) => s.id === openRequest.stationId);
    onOpenHandled?.();
    if (st) openStation(st);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest?.n]);
  const gridStations = map ? stations.filter((s) => !map.placedIds.has(s.id)) : stations;

  // Действия карточек: актуальные обработчики — в ref, наружу — постоянные функции,
  // чтобы карточки без изменений не перерисовывались на каждом тике часов
  const latest = useRef<Record<'onOpen' | 'onClose' | 'onPause' | 'onExtend', (st: Station) => void>>(null!);
  latest.current = {
    onOpen: (st) => st.activeSession && setOpened({ ...st.activeSession, stationName: st.activeSession.stationName ?? st.name }),
    onClose: (st) => st.activeSession && setPaying({ id: st.activeSession.id, name: st.name, seed: st.activeSession }),
    onPause: async (st) => {
      const sess = st.activeSession;
      if (!sess) return;
      const resume = !!sess.pausedAt;
      const r = await run(() => api(`/api/sessions/${sess.id}/${resume ? 'resume' : 'pause'}`, { method: 'POST', body: {} }), {
        success: resume ? `${st.name}: время снова идёт` : `${st.name}: на паузе`,
      });
      if (r) changed();
    },
    onExtend: async (st) => {
      const id = st.activeSession?.id;
      if (!id) return;
      const r = await run(() => api(`/api/sessions/${id}/extend`, { method: 'POST', body: { minutes: 30 } }));
      if (!r) return;
      changed();
      // Нажали по ошибке — убрать прямо из уведомления
      toast.action(`${st.name}: +30 минут`, 'Отменить', async () => {
        const u = await run(() => api(`/api/sessions/${id}/unextend`, { method: 'POST', body: { minutes: 30 } }), { success: `${st.name}: продление убрано` });
        if (u) changed();
      });
    },
  };
  const cardActions = useMemo(
    () => ({
      onOpen: (st: Station) => latest.current.onOpen(st),
      onClose: (st: Station) => latest.current.onClose(st),
      onPause: (st: Station) => latest.current.onPause(st),
      onExtend: (st: Station) => latest.current.onExtend(st),
    }),
    [],
  );

  return (
    <>
      {map && (
        <FloorPlanLive
          floor={map.floor}
          placements={map.placements}
          stations={byId}
          now={now}
          bookings={summary?.bookings?.upcoming ?? []}
          mode={map.mode}
          heat={map.heat}
          canMove={can('session.start') && user?.role !== 'owner'}
          onOpen={openStation}
          onMove={moveSession}
        />
      )}
      {map && gridStations.length > 0 && <div className={sectionTitle}>Не на плане</div>}
      <div className={stationsGrid}>
        {gridStations.map((s) => (
          <StationCard
            key={s.id}
            station={s}
            // Свободной точке хватает минутной точности (простой, бронь) — она не перерисовывается каждую секунду
            now={s.activeSession ? now : Math.floor(now / 60000) * 60000}
            compact={compact}
            onStart={setStarting}
            onOpen={cardActions.onOpen}
            onClose={cardActions.onClose}
            onBar={setBarFor}
            onPause={cardActions.onPause}
            onExtend={cardActions.onExtend}
          />
        ))}
      </div>

      {starting && (
        <StartSessionSheet
          station={starting}
          onClose={() => setStarting(null)}
          onDone={() => {
            setStarting(null);
            changed();
          }}
        />
      )}
      {opened && (
        <SessionSheet
          sessionId={opened.id}
          seed={opened}
          stations={allStations}
          onClose={() => setOpened(null)}
          onChanged={changed}
          onFinish={(s) => {
            setOpened(null);
            setPaying({ id: s.id, name: s.stationName ?? '', seed: s });
          }}
        />
      )}
      {paying && (
        <PaymentSheet
          sessionId={paying.id}
          stationName={paying.name}
          seed={paying.seed}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            changed();
          }}
        />
      )}
      {barFor?.activeSession && (
        <AddItemsSheet
          sessionId={barFor.activeSession.id}
          stationName={barFor.name}
          onClose={() => setBarFor(null)}
          onDone={() => {
            setBarFor(null);
            changed();
          }}
        />
      )}
    </>
  );
}
