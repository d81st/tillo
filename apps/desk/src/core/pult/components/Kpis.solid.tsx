/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { formatTime, formatUZS } from '../../../shared/format';
import type { Summary } from '../../../shared/types';
import { useNavigate } from '../../../solid/shared/router';
import { Sparkline } from './Sparkline.solid';
import { CountUp, DashKpi } from './parts.solid';

/**
 * Ряд показателей пульта (как PultKpis): выручка, касса, плитки модулей, карта. Номера плиток (для очерёдности
 * появления) — как у React: выручка 0, касса 1, модули — со следующего, карта — после двух номеров модулей.
 */
export function PultKpis(props: {
  showMoney: boolean;
  sells: boolean;
  delta: number | null;
  shift: Summary['shift'];
  hours: number[];
  elapsedIdx: number;
  todayByHour: Array<{ hour: number; revenue: number }>;
  sm: Summary | null | undefined;
  withShifts: boolean;
  /** Плитки модулей после «В кассе» (точки, брони): i — номер первой плитки */
  modules: (i: number) => JSX.Element;
}) {
  const navigate = useNavigate();
  const first = () => (props.showMoney && props.sells) || props.withShifts;
  const cashI = () => (first() ? 1 : 0);
  const modI = () => cashI() + (props.withShifts ? 1 : 0);
  return (
    <div class="flex flex-wrap gap-3">
      <Show
        when={props.showMoney && props.sells}
        fallback={
          <Show when={props.withShifts}>
            <DashKpi i={0} icon="chart" label="Выручка смены" tone="in" onClick={() => navigate('/shift')}>
              <Show when={props.shift} fallback="—">
                <CountUp value={props.shift!.revenue} suffix="сум" />
              </Show>
            </DashKpi>
          </Show>
        }
      >
        <DashKpi
          i={0}
          icon="chart"
          label="Выручка сегодня"
          tone="in"
          onClick={() => navigate('/reports')}
          sub={
            props.delta !== null ? (
              <>
                <b class={props.delta >= 0 ? 'text-money-in' : 'text-money-out'}>
                  {props.delta >= 0 ? '+' : ''}
                  {props.delta}%
                </b>{' '}
                к вчера на это время
              </>
            ) : props.shift ? (
              `смена: ${formatUZS(props.shift.revenue)}`
            ) : undefined
          }
          aside={<Sparkline values={props.hours.slice(0, props.elapsedIdx + 1).map((h) => props.todayByHour.find((x) => x.hour === h)?.revenue ?? 0)} />}
        >
          <Show when={props.sm?.today} fallback="—">
            <CountUp value={props.sm!.today!.revenue} suffix="сум" />
          </Show>
        </DashKpi>
      </Show>
      <Show when={props.withShifts}>
        <DashKpi i={cashI()} icon="cash" label="В кассе" onClick={() => navigate('/shift')} sub={props.shift ? `наличные · смена с ${formatTime(props.shift.openedAt)}` : 'смена не открыта'}>
          <Show when={props.shift} fallback="—">
            <CountUp value={props.shift!.expectedCash} suffix="сум" />
          </Show>
        </DashKpi>
      </Show>
      {props.modules(modI())}
      <Show when={!props.showMoney && props.withShifts}>
        <DashKpi i={modI() + 2} icon="card" label="Карта за смену" onClick={() => navigate('/shift')}>
          <Show when={props.shift} fallback="—">
            <CountUp value={props.shift!.cardIn} suffix="сум" />
          </Show>
        </DashKpi>
      </Show>
    </div>
  );
}
