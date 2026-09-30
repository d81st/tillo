import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling } from '../shared/hooks';
import { formatUZS, plural } from '../shared/format';
import { Icon, type IconName } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Button, EmptyState, ErrorState, SkeletonGrid, Toolbar } from '../shared/ui';
import type { Station } from '../shared/types';
import StationBoard from '../components/StationBoard';
import QuickPos from '../components/QuickPos';
import OpenShiftSheet from '../components/OpenShiftSheet';

function Kpi({ label, value, sub, icon, tone, onClick }: { label: string; value: string | null; sub?: string; icon: IconName; tone?: string; onClick?: () => void }) {
  return (
    <button type="button" className={`kpi ${tone ? `kpi-${tone}` : ''}`} onClick={onClick}>
      <span className="kpi-label">
        <Icon name={icon} size={16} />
        {label}
      </span>
      {value === null ? <span className="skeleton" style={{ height: 24, width: '70%' }} /> : <span className="kpi-value">{value}</span>}
      {sub && <span className="kpi-sub">{sub}</span>}
    </button>
  );
}

/** Главный экран — «пульт клуба»: сводка, предупреждения, живая сетка столов, быстрый бар */
export default function PultPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { summary, refresh: refreshSummary } = useSummary();
  const [openShift, setOpenShift] = useState(false);
  const st = usePolling(async () => {
    const list = await api<Station[]>('/api/stations');
    return list;
  }, 10000);
  usePageRefresh(st.refresh);

  const stations = (st.data ?? []).filter((s) => s.isActive);
  const busy = stations.filter((s) => s.activeSession);
  const ordered = [...busy, ...stations.filter((s) => !s.activeSession)];
  const sm = summary;
  const shift = sm?.shift ?? null;
  const today = sm?.today ?? null;
  const showMoney = can('reports.view');

  const warnings: Array<{ tone: 'danger' | 'warning'; icon: IconName; text: string; to: string }> = [];
  if (sm) {
    for (const t of sm.timeUpSessions) warnings.push({ tone: 'danger', icon: 'alert', text: `Время вышло: ${t.stationName}`, to: '/stations' });
    if (sm.debts.customers > 0 && can('debts.manage'))
      warnings.push({ tone: 'warning', icon: 'debt', text: `${sm.debts.customers} ${plural(sm.debts.customers, 'долг', 'долга', 'долгов')} на ${formatUZS(sm.debts.total)}`, to: '/debtors' });
    if (sm.lowStock > 0)
      warnings.push({ tone: 'warning', icon: 'box', text: `${sm.lowStock} ${plural(sm.lowStock, 'товар', 'товара', 'товаров')} на исходе`, to: '/bar' });
  }

  return (
    <div>
      <Toolbar updatedAt={st.updatedAt} onRefresh={async () => { await Promise.all([st.refresh(), refreshSummary()]); }} />

      {sm && !shift && (
        <div className="alert-list" style={{ marginTop: 0, marginBottom: 12 }}>
          <div className="alert-tile info">
            <Icon name="shift" size={24} />
            <span className="grow">
              <b>Смена не открыта.</b> Старт сессий и продажи недоступны.
            </span>
            {can('shift.open') && (
              <Button tone="primary" size="sm" onClick={() => setOpenShift(true)}>
                Открыть
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="grid-2 wide-4">
        {showMoney ? (
          <>
            <Kpi icon="chart" label="Выручка сегодня" value={today ? formatUZS(today.revenue) : null} sub={shift ? `смена: ${formatUZS(shift.revenue)}` : undefined} tone="in" onClick={() => navigate('/reports')} />
            <Kpi icon="grid" label="Активные сессии" value={sm ? `${sm.stations.busy}` : null} sub={sm ? `из ${sm.stations.total} точек` : undefined} onClick={() => navigate('/stations')} tone={sm?.stations.timeUp ? 'out' : undefined} />
            <Kpi icon="wallet" label="Расходы сегодня" value={today ? formatUZS(today.expenses) : null} tone="out" onClick={() => navigate('/expenses')} />
            <Kpi icon="check" label="Чистая прибыль" value={today ? formatUZS(today.netProfit) : null} sub="сегодня" onClick={() => navigate('/reports')} />
          </>
        ) : (
          <>
            <Kpi icon="chart" label="Выручка смены" value={sm ? formatUZS(shift?.revenue ?? 0) : null} tone="in" onClick={() => navigate('/shift')} />
            <Kpi icon="grid" label="Активные сессии" value={sm ? `${sm.stations.busy}` : null} sub={sm ? `из ${sm.stations.total} точек` : undefined} onClick={() => navigate('/stations')} />
            <Kpi icon="cash" label="Наличные в кассе" value={sm ? formatUZS(shift?.expectedCash ?? 0) : null} onClick={() => navigate('/shift')} />
            <Kpi icon="card" label="Карта за смену" value={sm ? formatUZS(shift?.cardIn ?? 0) : null} tone="card" onClick={() => navigate('/shift')} />
          </>
        )}
      </div>

      {warnings.length > 0 && (
        <div className="alert-list">
          {warnings.map((w) => (
            <button key={w.text} type="button" className={`alert-tile ${w.tone}`} onClick={() => navigate(w.to)}>
              <Icon name={w.icon} size={20} />
              <span className="grow">{w.text}</span>
              <Icon name="chevronRight" size={20} />
            </button>
          ))}
        </div>
      )}

      <div className="section-title">
        <Icon name="grid" size={20} /> Столы
        <span className="muted" style={{ fontWeight: 500 }}>
          {busy.length} из {stations.length} заняты
        </span>
      </div>
      {st.error && <ErrorState message={st.error} onRetry={st.refresh} />}
      {st.loading && !st.data ? (
        <SkeletonGrid count={4} className="stations-grid" />
      ) : stations.length === 0 ? (
        <EmptyState
          icon="grid"
          title="Точек пока нет"
          text="Добавьте столы и приставки в настройках."
          action={can('stations.manage') ? <Button tone="primary" onClick={() => navigate('/settings?tab=stations')}>Добавить точку</Button> : undefined}
        />
      ) : (
        <StationBoard stations={ordered} allStations={st.data ?? []} reload={st.refresh} compact />
      )}

      {can('bar.sell') && <QuickPos stations={st.data ?? []} onSold={st.refresh} />}

      {openShift && (
        <OpenShiftSheet
          onClose={() => setOpenShift(false)}
          onDone={() => {
            setOpenShift(false);
            refreshSummary();
          }}
        />
      )}
    </div>
  );
}
