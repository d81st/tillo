import { useNavigate } from 'react-router-dom';
import { formatTime, formatUZS, plural } from '../../../shared/format';
import type { ReactNode } from 'react';
import type { Summary } from '../../../shared/types';
import { CountUp, DashKpi, Sparkline } from './parts';

export function PultKpis({
  showMoney, sells, delta, shift, hours, elapsedIdx, todayByHour, sm, withShifts, seeDebts, modules,
}: {
  showMoney: boolean;
  sells: boolean;
  delta: number | null;
  shift: Summary['shift'];
  hours: number[];
  elapsedIdx: number;
  todayByHour: Array<{ hour: number; revenue: number }>;
  sm: Summary | null | undefined;
  withShifts: boolean;
  seeDebts: boolean;
  /** Плитки модулей после «В кассе» (точки, брони): i — номер первой плитки */
  modules: (i: number) => ReactNode;
}) {
  const navigate = useNavigate();
  let ki = 0;
  const mods = () => {
    const at = ki;
    ki += 2;
    return modules(at);
  };
  return (
    <div className="flex flex-wrap gap-3">
      {showMoney && sells ? (
        <DashKpi
          i={ki++}
          icon="chart"
          label="Выручка сегодня"
          tone="in"
          onClick={() => navigate('/reports')}
          sub={
            delta !== null ? (
              <>
                <b className={delta >= 0 ? 'text-money-in' : 'text-money-out'}>
                  {delta >= 0 ? '+' : ''}
                  {delta}%
                </b>{' '}
                к вчера на это время
              </>
            ) : shift ? (
              `смена: ${formatUZS(shift.revenue)}`
            ) : undefined
          }
          aside={<Sparkline values={hours.slice(0, elapsedIdx + 1).map((h) => todayByHour.find((x) => x.hour === h)?.revenue ?? 0)} />}
        >
          {sm?.today ? <CountUp value={sm.today.revenue} suffix="сум" /> : '—'}
        </DashKpi>
      ) : (
        withShifts && (
          <DashKpi i={ki++} icon="chart" label="Выручка смены" tone="in" onClick={() => navigate('/shift')}>
            {shift ? <CountUp value={shift.revenue} suffix="сум" /> : '—'}
          </DashKpi>
        )
      )}
      {withShifts && (
        <DashKpi i={ki++} icon="cash" label="В кассе" onClick={() => navigate('/shift')} sub={shift ? `наличные · смена с ${formatTime(shift.openedAt)}` : 'смена не открыта'}>
          {shift ? <CountUp value={shift.expectedCash} suffix="сум" /> : '—'}
        </DashKpi>
      )}
      {mods()}
      {seeDebts && (
        <DashKpi
          i={ki++}
          icon="debt"
          label="Долги клиентов"
          tone="debt"
          onClick={() => navigate('/debtors')}
          sub={
            sm ? (
              <>
                {sm.debts.customers} {plural(sm.debts.customers, 'клиент', 'клиента', 'клиентов')}
                {sm.debts.dueCount > 0 && <b className="text-money-out"> · {sm.debts.dueCount} позвонить</b>}
              </>
            ) : undefined
          }
        >
          {sm ? <CountUp value={sm.debts.total} suffix="сум" /> : '—'}
        </DashKpi>
      )}
      {!showMoney && withShifts && (
        <DashKpi i={ki++} icon="card" label="Карта за смену" onClick={() => navigate('/shift')}>
          {shift ? <CountUp value={shift.cardIn} suffix="сум" /> : '—'}
        </DashKpi>
      )}
    </div>
  );
}
