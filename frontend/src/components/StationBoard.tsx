import { useEffect, useState } from 'react';
import { api, apiEvents } from '../shared/api';
import { useNow } from '../shared/hooks';
import { useSummary } from '../shared/summary';
import { useAction } from '../shared/ui';
import type { Station } from '../shared/types';
import AddItemsSheet from './AddItemsSheet';
import PaymentSheet from './PaymentSheet';
import SessionSheet from './SessionSheet';
import StartSessionSheet from './StartSessionSheet';
import StationCard from './StationCard';

/** Сетка точек + все диалоги сессии (старт, экран сессии, оплата, бар на стол) */
export default function StationBoard({
  stations,
  allStations,
  reload,
  compact,
}: {
  stations: Station[];
  allStations: Station[];
  reload: () => Promise<void> | void;
  compact?: boolean;
}) {
  const now = useNow(1000);
  const { refresh: refreshSummary } = useSummary();
  const { run } = useAction();
  const [starting, setStarting] = useState<Station | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [paying, setPaying] = useState<{ id: number; name: string } | null>(null);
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

  return (
    <>
      <div className="stations-grid">
        {stations.map((s) => (
          <StationCard
            key={s.id}
            station={s}
            now={now}
            compact={compact}
            onStart={setStarting}
            onOpen={(st) => st.activeSession && setOpenId(st.activeSession.id)}
            onClose={(st) => st.activeSession && setPaying({ id: st.activeSession.id, name: st.name })}
            onBar={setBarFor}
            onPause={async (st) => {
              const sess = st.activeSession;
              if (!sess) return;
              const resume = !!sess.pausedAt;
              const r = await run(() => api(`/api/sessions/${sess.id}/${resume ? 'resume' : 'pause'}`, { method: 'POST', body: {} }), {
                success: resume ? `${st.name}: время снова идёт` : `${st.name}: на паузе`,
              });
              if (r) changed();
            }}
            onExtend={async (st) => {
              if (!st.activeSession) return;
              const r = await run(() => api(`/api/sessions/${st.activeSession!.id}/extend`, { method: 'POST', body: { minutes: 30 } }), {
                success: `${st.name}: +30 минут`,
              });
              if (r) changed();
            }}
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
      {openId !== null && (
        <SessionSheet
          sessionId={openId}
          stations={allStations}
          onClose={() => setOpenId(null)}
          onChanged={changed}
          onFinish={(s) => {
            setOpenId(null);
            setPaying({ id: s.id, name: s.stationName ?? '' });
          }}
        />
      )}
      {paying && (
        <PaymentSheet
          sessionId={paying.id}
          stationName={paying.name}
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
