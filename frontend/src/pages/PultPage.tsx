import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling } from '../shared/hooks';
import { formatTime, formatUZS, plural } from '../shared/format';
import { Icon, type IconName } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Button, EmptyState, ErrorState, SkeletonGrid, Toolbar } from '../shared/ui';
import type { Station } from '../shared/types';
import StationBoard from '../components/StationBoard';
import QuickPos from '../components/QuickPos';
import OpenShiftSheet from '../components/OpenShiftSheet';
import { BookingBadge } from './BookingsPage';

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
  const { can, canAny, hasModule } = useAuth();
  const withStations = hasModule('stations');
  const withShifts = hasModule('shifts');
  const withBar = hasModule('bar');
  const withDebts = hasModule('debts');
  const navigate = useNavigate();
  const { summary, refresh: refreshSummary } = useSummary();
  const [openShift, setOpenShift] = useState(false);
  const st = usePolling(async () => (withStations ? api<Station[]>('/api/stations') : ([] as Station[])), 10000, [withStations]);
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
    if (sm.debts.unapprovedCount > 0 && can('debts.approve'))
      warnings.push({
        tone: 'warning',
        icon: 'shield',
        text: `Ждут утверждения: ${sm.debts.unapprovedCount} ${plural(sm.debts.unapprovedCount, 'погашение', 'погашения', 'погашений')} на ${formatUZS(sm.debts.unapprovedTotal)}`,
        to: '/debtors?tab=approve',
      });
    if (sm.debts.dueCount > 0 && canAny('debts.manage', 'reports.view'))
      warnings.push({ tone: 'danger', icon: 'phone', text: `Пора напомнить о долге: ${sm.debts.dueCount} ${plural(sm.debts.dueCount, 'клиент', 'клиента', 'клиентов')}`, to: '/debtors' });
    if (sm.debts.customers > 0 && can('debts.manage'))
      warnings.push({ tone: 'warning', icon: 'debt', text: `${sm.debts.customers} ${plural(sm.debts.customers, 'долг', 'долга', 'долгов')} на ${formatUZS(sm.debts.total)}`, to: '/debtors' });
    if (withBar && sm.lowStock > 0)
      warnings.push({ tone: 'warning', icon: 'box', text: `${sm.lowStock} ${plural(sm.lowStock, 'товар', 'товара', 'товаров')} на исходе`, to: '/bar' });
    // Брони: опоздавшие и те, к которым стол ещё не освободился
    for (const b of sm.bookings?.upcoming ?? []) {
      if (b.late) warnings.push({ tone: 'danger', icon: 'calendar', text: `Опаздывает по брони: ${b.customerName}, ${b.stationName} с ${formatTime(b.startsAt)}`, to: '/bookings' });
      else if (!b.waiting && new Date(b.startsAt).getTime() - Date.now() <= 30 * 60_000 && (st.data ?? []).some((s) => s.id === b.stationId && s.activeSession))
        warnings.push({ tone: 'warning', icon: 'calendar', text: `Бронь в ${formatTime(b.startsAt)} на ${b.stationName} (${b.customerName}), а стол ещё занят`, to: '/stations' });
    }
  }
  const nextBookings = (sm?.bookings?.upcoming ?? []).slice(0, 4);

  return (
    <div>
      <Toolbar updatedAt={st.updatedAt} onRefresh={async () => { await Promise.all([st.refresh(), refreshSummary()]); }} />

      {sm && withShifts && !shift && can('shift.open') && (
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
        {!withStations ? (
          <>
            {withDebts && (
              <>
                <Kpi icon="debt" label="Долги клиентов" value={sm ? formatUZS(sm.debts.total) : null} sub={sm ? `${sm.debts.customers} ${plural(sm.debts.customers, 'должник', 'должника', 'должников')}` : undefined} tone="out" onClick={() => navigate('/debtors')} />
                <Kpi icon="phone" label="Позвонить сегодня" value={sm ? `${sm.debts.dueCount}` : null} sub="срок возврата наступил" tone={sm?.debts.dueCount ? 'out' : undefined} onClick={() => navigate('/debtors')} />
              </>
            )}
            {withBar && showMoney && <Kpi icon="chart" label="Выручка сегодня" value={today ? formatUZS(today.revenue) : null} tone="in" onClick={() => navigate('/reports')} />}
            {can('debts.approve') && (
              <Kpi icon="shield" label="Ждут утверждения" value={sm ? formatUZS(sm.debts.unapprovedTotal) : null} sub={sm ? `${sm.debts.unapprovedCount} ${plural(sm.debts.unapprovedCount, 'погашение', 'погашения', 'погашений')}` : undefined} onClick={() => navigate('/debtors?tab=approve')} />
            )}
            {showMoney && withShifts && <Kpi icon="cash" label="Наличные в кассе" value={sm ? formatUZS(shift?.expectedCash ?? 0) : null} onClick={() => navigate('/shift')} />}
          </>
        ) : showMoney ? (
          <>
            <Kpi icon="chart" label="Выручка сегодня" value={today ? formatUZS(today.revenue) : null} sub={shift ? `смена: ${formatUZS(shift.revenue)}` : undefined} tone="in" onClick={() => navigate('/reports')} />
            <Kpi icon="grid" label="Активные сессии" value={sm ? `${sm.stations.busy}` : null} sub={sm ? `из ${sm.stations.total} точек` : undefined} onClick={() => navigate('/stations')} tone={sm?.stations.timeUp ? 'out' : undefined} />
            {hasModule('expenses') ? (
              <Kpi icon="wallet" label="Расходы сегодня" value={today ? formatUZS(today.expenses) : null} tone="out" onClick={() => navigate('/expenses')} />
            ) : withDebts ? (
              <Kpi icon="debt" label="Долги клиентов" value={sm ? formatUZS(sm.debts.total) : null} tone="out" onClick={() => navigate('/debtors')} />
            ) : (
              <Kpi icon="history" label="Сессий сегодня" value={today ? `${today.sessionsCount}` : null} onClick={() => navigate('/history')} />
            )}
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

      {withStations && hasModule('bookings') && (
        <>
          <div className="section-title">
            <Icon name="calendar" size={20} /> Брони
            <Button tone="ghost" size="sm" onClick={() => navigate('/bookings')} style={{ marginLeft: 'auto' }}>
              Все брони
            </Button>
          </div>
          {nextBookings.length === 0 ? (
            <div className="muted" style={{ fontSize: 13 }}>Ближайших броней нет</div>
          ) : (
            <div className="card card-tight lines">
              {nextBookings.map((b) => (
                <button type="button" className="booking-row" key={b.id} onClick={() => navigate('/bookings')}>
                  <span className="booking-time num">{formatTime(b.startsAt)}</span>
                  <span className="booking-who">
                    {b.customerName}
                    <small>{b.stationName}</small>
                  </span>
                  <BookingBadge b={b} />
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {withStations && (
        <>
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

        </>
      )}

      {!withStations && canAny('debts.manage') && (
        <div className="row wrap mt" style={{ gap: 8 }}>
          <Button tone="primary" icon="debt" onClick={() => navigate('/debtors')}>
            Должники
          </Button>
          <Button tone="secondary" icon="book" onClick={() => navigate('/customers')}>
            Клиенты
          </Button>
        </div>
      )}

      {withBar && can('bar.sell') && <QuickPos stations={st.data ?? []} onSold={st.refresh} />}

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
