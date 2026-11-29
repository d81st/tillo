import { formatDuration, formatUZS } from '../../../../shared/format';
import { Icon } from '../../../../shared/icons';
import { barFill, barList, barRow, barTrack } from '../../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import type { ClubReport } from '../stations.report';

/** Отчёт: выручка по точкам */
export default function StationsReportCard({ r }: { r: ClubReport }) {
  const max = Math.max(...r.byStation.map((x) => x.revenue), 1);
  return (
    <Card>
      <CardTitle><Icon name="station" size={20} /> По точкам</CardTitle>
      <div className={barList}>
        {r.byStation.map((s) => (
          <div className={barRow} key={s.stationId}>
            <span style={{ overflowWrap: 'anywhere' }}>{s.name}<div className="text-faint" style={{ fontSize: 12 }}>{s.sessionsCount} сесс. · {formatDuration(s.totalMinutes)}</div></span>
            <span className={barTrack}><span className={barFill} style={{ display: 'block', width: `${(s.revenue / max) * 100}%` }} /></span>
            <b className="tabular-nums">{formatUZS(s.revenue)}</b>
          </div>
        ))}
      </div>
    </Card>
  );
}
