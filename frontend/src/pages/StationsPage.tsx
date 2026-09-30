import { useNavigate } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling, useStoredState } from '../shared/hooks';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Button, EmptyState, ErrorState, Segmented, SkeletonGrid, Toolbar } from '../shared/ui';
import type { Station, StationType } from '../shared/types';
import StationBoard from '../components/StationBoard';
import { TYPE_SHORT } from '../shared/format';

type Seg = 'all' | StationType;

/** Столы: одна сетка с переключателем типа точки (вместо дублирующих разделов) */
export default function StationsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { refresh: refreshSummary } = useSummary();
  const [seg, setSeg] = useStoredState<Seg>('gc.stations.seg', 'all');
  const st = usePolling(() => api<Station[]>('/api/stations'), 10000);
  usePageRefresh(st.refresh);

  const stations = (st.data ?? []).filter((s) => s.isActive);
  const types = [...new Set(stations.map((s) => s.type))];
  const count = (t: Seg) => {
    const xs = t === 'all' ? stations : stations.filter((s) => s.type === t);
    return `${xs.filter((s) => s.activeSession).length}/${xs.length}`;
  };
  const current: Seg = seg !== 'all' && !types.includes(seg) ? 'all' : seg;
  const shown = current === 'all' ? stations : stations.filter((s) => s.type === current);

  return (
    <div>
      <Toolbar updatedAt={st.updatedAt} onRefresh={async () => { await Promise.all([st.refresh(), refreshSummary()]); }}>
        {can('stations.manage') && (
          <Button tone="secondary" size="sm" icon="settings" onClick={() => navigate('/settings?tab=stations')}>
            Точки
          </Button>
        )}
      </Toolbar>
      {types.length > 1 && (
        <div className="mb">
          <Segmented
            block
            value={current}
            onChange={setSeg}
            options={[
              { value: 'all' as Seg, label: 'Все', count: undefined },
              ...types.map((t) => ({ value: t as Seg, label: TYPE_SHORT[t] })),
            ].map((o) => ({ ...o, label: `${o.label} · ${count(o.value)}` }))}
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
