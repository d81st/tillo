/** @jsxImportSource solid-js */
import { For } from 'solid-js';
import { formatDuration, formatUZS } from '../../../../shared/format';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../../solid/components/ui/parts.solid';
import { barFill, barList, barRow, barTrack } from '../../../../solid/shared/ui';
import type { ClubReport } from '../stations.report';

/** Отчёт: выручка по точкам */
export default function StationsReportCard(props: { r: ClubReport }) {
  const max = () => Math.max(...props.r.byStation.map((x) => x.revenue), 1);
  return (
    <Card>
      <CardTitle>
        <Icon name="station" size={20} /> По точкам
      </CardTitle>
      <div class={barList}>
        <For each={props.r.byStation}>
          {(s) => (
            <div class={barRow}>
              <span style={{ 'overflow-wrap': 'anywhere' }}>
                {s.name}
                <div class="text-faint" style={{ 'font-size': '12px' }}>
                  {s.sessionsCount} сесс. · {formatDuration(s.totalMinutes)}
                </div>
              </span>
              <span class={barTrack}>
                <span class={barFill} style={{ display: 'block', width: `${(s.revenue / max()) * 100}%` }} />
              </span>
              <b class="tabular-nums">{formatUZS(s.revenue)}</b>
            </div>
          )}
        </For>
      </div>
    </Card>
  );
}
