import { useNavigate } from 'react-router-dom';
import { formatDuration, formatUZS } from '../../../../shared/format';
import { Icon } from '../../../../shared/icons';
import { useTerms } from '../../../../shared/industry';
import { Button, lineLabel, lineRow, lineStack, lineValue } from '../../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import type { ClubShift, ShiftBreakdownRow } from '../stations.report';

/** Таблица отчёта: точка или сотрудник — сессий, наиграно, сумма */
function BreakdownTable({ title, rows }: { title: string; rows: ShiftBreakdownRow[] }) {
  if (!rows.length) return null;
  return (
    <div>
      <div className="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{title}</div>
      <div className={lineStack}>
        {rows.map((r) => (
          <div {...lineRow('sub')} key={r.name}>
            <span className={lineLabel}>
              <span>
                {r.name}
                <small style={{ display: 'block' }}>{r.sessions} сесс. · {formatDuration(r.minutes)}</small>
              </span>
            </span>
            <span className={lineValue}>{formatUZS(r.total)}</span>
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
