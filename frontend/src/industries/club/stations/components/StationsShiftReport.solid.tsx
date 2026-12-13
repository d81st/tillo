/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { formatDuration, formatUZS } from '../../../../shared/format';
import { Icon } from '../../../../solid/shared/icons.solid';
import { useTerms } from '../../../../solid/shared/industry';
import { useNavigate } from '../../../../solid/shared/router';
import { Card, CardTitle } from '../../../../solid/components/ui/parts.solid';
import { Button, barFill, barList, barRow, barTrack } from '../../../../solid/shared/ui';
import type { ClubShift, ShiftBreakdownRow } from '../stations.report';

/** Точка или сотрудник: полоса — доля выручки смены, рядом сессии, наиграно и сумма */
function BreakdownTable(props: { title: string; rows: ShiftBreakdownRow[] }) {
  const max = () => Math.max(...props.rows.map((r) => r.total), 1);
  return (
    <Show when={props.rows.length}>
      <div>
        <div class="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{props.title}</div>
        <div class={barList}>
          <For each={props.rows}>
            {(r) => (
              <div class={barRow}>
                <span style={{ 'overflow-wrap': 'anywhere' }}>
                  {r.name}
                  <div class="text-faint" style={{ 'font-size': '12px' }}>
                    {r.sessions} сесс. · {formatDuration(r.minutes)}
                  </div>
                </span>
                <span class={barTrack}>
                  <span class={barFill} style={{ display: 'block', width: `${(r.total / max()) * 100}%` }} />
                </span>
                <b class="tabular-nums">{formatUZS(r.total)}</b>
              </div>
            )}
          </For>
        </div>
      </div>
    </Show>
  );
}

/** Отчёт смены клуба (как StationsShiftReport.tsx, только просмотр): сколько наиграно, по точкам и кто открывал время */
export default function StationsShiftReport(props: { s: ClubShift }) {
  const navigate = useNavigate();
  const t = useTerms();
  const s = () => props.s;
  return (
    <Card>
      <CardTitle>
        <Icon name="chart" size={20} /> Отчёт смены
      </CardTitle>
      <div class="mb-2.5 text-[14px] text-muted-foreground">
        {s().sessionsCount} сесс. · наиграно {formatDuration(s().totalMinutes)} · время {formatUZS(s().timeRevenue)} · {t().sales.toLowerCase()} {formatUZS(s().barRevenue)}
        {s().discounts > 0 ? ` · скидки ${formatUZS(s().discounts)}` : ''}
      </div>
      <Show when={(s().byStation?.length ?? 0) > 0} fallback={<div class="text-[14px] text-muted-foreground">Закрытых сессий пока нет</div>}>
        <div class="flex flex-col gap-3">
          <BreakdownTable title="По точкам" rows={s().byStation ?? []} />
          <Show when={(s().byStaff?.length ?? 0) > 1}>
            <BreakdownTable title="Кто открывал время" rows={s().byStaff ?? []} />
          </Show>
        </div>
      </Show>
      <Button tone="ghost" size="sm" icon="history" class="mt-2" onClick={() => navigate(`/history?shiftId=${s().id}`)}>
        Все сессии смены
      </Button>
    </Card>
  );
}
