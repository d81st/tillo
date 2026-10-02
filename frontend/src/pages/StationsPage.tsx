import { useNavigate } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling, useStoredState } from '../shared/hooks';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Button, Chips, EmptyState, ErrorState, SkeletonGrid, Toolbar } from '../shared/ui';
import type { Station } from '../shared/types';
import StationBoard from '../components/StationBoard';
import { zoneLabel } from '../shared/format';

/** 'all' или название зоны (пустая строка — точки без зоны) */
type Seg = string;
const ALL = '\u0000all';

/** Столы: одна сетка с переключателем зон, которые владелец задаёт сам */
export default function StationsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { refresh: refreshSummary } = useSummary();
  const [seg, setSeg] = useStoredState<Seg>('gc.stations.zone', ALL);
  const st = usePolling(() => api<Station[]>('/api/stations'), 10000);
  usePageRefresh(st.refresh);

  const stations = (st.data ?? []).filter((s) => s.isActive);
  const zones = [...new Set(stations.map((s) => s.zone))];
  const count = (z: Seg) => {
    const xs = z === ALL ? stations : stations.filter((s) => s.zone === z);
    return `${xs.filter((s) => s.activeSession).length}/${xs.length}`;
  };
  const current: Seg = seg !== ALL && !zones.includes(seg) ? ALL : seg;
  const shown = current === ALL ? stations : stations.filter((s) => s.zone === current);

  return (
    <div>
      <Toolbar updatedAt={st.updatedAt} onRefresh={async () => { await Promise.all([st.refresh(), refreshSummary()]); }}>
        {can('stations.manage') && (
          <Button tone="secondary" size="sm" icon="settings" onClick={() => navigate('/settings?tab=stations')}>
            Точки
          </Button>
        )}
      </Toolbar>
      {zones.length > 1 && (
        <div className="mb">
          <Chips
            value={current}
            onChange={setSeg}
            options={[{ value: ALL, label: 'Все' }, ...zones.map((z) => ({ value: z, label: zoneLabel(z) }))].map((o) => ({
              ...o,
              label: `${o.label} · ${count(o.value)}`,
            }))}
          />
        </div>
      )}
      {st.error && <ErrorState message={st.error} onRetry={st.refresh} />}
      {st.loading && !st.data ? (
        <SkeletonGrid count={6} className="stations-grid" />
      ) : shown.length === 0 ? (
        <EmptyState
          icon="grid"
          title="Точек нет"
          text="Добавьте столы и приставки в настройках — здесь появится живая сетка с таймерами."
          action={can('stations.manage') ? <Button tone="primary" onClick={() => navigate('/settings?tab=stations')}>Добавить точку</Button> : undefined}
        />
      ) : (
        <StationBoard stations={shown} allStations={st.data ?? []} reload={st.refresh} />
      )}
    </div>
  );
}
