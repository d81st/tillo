import { useNavigate } from 'react-router-dom';
import { formatDuration, formatUZS } from '../../../../shared/format';
import { Icon } from '../../../../shared/icons';
import { useTerms } from '../../../../shared/industry';
import { Button, barFill, barList, barRow, barTrack } from '../../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import type { ClubShift, ShiftBreakdownRow } from '../stations.report';

/** Точка или сотрудник: полоса — доля выручки смены, рядом сессии, наиграно и сумма */
function BreakdownTable({ title, rows }: { title: string; rows: ShiftBreakdownRow[] }) {
  if (!rows.length) return null;
  const max = Math.max(...rows.map((r) => r.total), 1);
  return (
    <div>
      <div className="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{title}</div>
      <div className={barList}>
        {rows.map((r) => (
          <div className={barRow} key={r.name}>
            <span style={{ overflowWrap: 'anywhere' }}>
              {r.name}
              <div className="text-faint" style={{ fontSize: 12 }}>{r.sessions} сесс. · {formatDuration(r.minutes)}</div>
            </span>
            <span className={barTrack}><span className={barFill} style={{ display: 'block', width: `${(r.total / max) * 100}%` }} /></span>
            <b className="tabular-nums">{formatUZS(r.total)}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Отчёт смены клуба (только просмотр): сколько наиграно, по точкам и кто открывал время */
export default function StationsShiftReport({ s }: { s: ClubShift }) {
  const navigate = useNavigate();
  const t = useTerms();
  return (
    <Card>
      <CardTitle><Icon name="chart" size={20} /> Отчёт смены</CardTitle>
      <div className="mb-2.5 text-[14px] text-muted-foreground">
        {s.sessionsCount} сесс. · наиграно {formatDuration(s.totalMinutes)} · время {formatUZS(s.timeRevenue)} · {t.sales.toLowerCase()} {formatUZS(s.barRevenue)}
        {s.discounts > 0 ? ` · скидки ${formatUZS(s.discounts)}` : ''}
      </div>
      {(s.byStation?.length ?? 0) === 0 ? (
        <div className="text-[14px] text-muted-foreground">Закрытых сессий пока нет</div>
      ) : (
        <div className="flex flex-col gap-3">
          <BreakdownTable title="По точкам" rows={s.byStation ?? []} />
          {(s.byStaff?.length ?? 0) > 1 && <BreakdownTable title="Кто открывал время" rows={s.byStaff ?? []} />}
        </div>
      )}
      <Button tone="ghost" size="sm" icon="history" className="mt-2" onClick={() => navigate(`/history?shiftId=${s.id}`)}>
        Все сессии смены
      </Button>
    </Card>
  );
}
