import { formatUZS } from '../../../shared/format';

/** Столбчатый график выручки по дням (SVG, без библиотек); подписи — числа месяца */
export default function RevenueChart({ days }: { days: Array<{ day: string; totalRevenue: number }> }) {
  const max = Math.max(...days.map((d) => d.totalRevenue), 1);
  const barW = days.length > 20 ? 16 : 26;
  const gap = 6;
  const chartH = 150;
  const labelH = 20;
  const width = Math.max(days.length * (barW + gap) + gap, 280);
  const short = (v: number) => (v >= 1_000_000 ? (v / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'М' : v >= 1000 ? Math.round(v / 1000) + 'к' : String(v));
  return (
    <div className="overflow-x-auto [-webkit-overflow-scrolling:touch]">
      <svg width={width} height={chartH + labelH} viewBox={`0 0 ${width} ${chartH + labelH}`} role="img" aria-label="Выручка по дням">
        {days.map((d, i) => {
          const h = Math.round((Math.max(d.totalRevenue, 0) / max) * (chartH - 26));
          const x = gap + i * (barW + gap);
          const zero = d.totalRevenue <= 0;
          return (
            <g key={d.day}>
              <title>{`${d.day}: ${formatUZS(d.totalRevenue)}`}</title>
              <rect x={x} y={zero ? chartH - 2 : chartH - h} width={barW} height={zero ? 2 : h} rx={4} fill={zero ? 'var(--surface-3)' : 'var(--accent)'} />
              {!zero && barW >= 20 && (
                <text x={x + barW / 2} y={chartH - h - 5} textAnchor="middle" fontSize="10" fill="var(--muted)">
                  {short(d.totalRevenue)}
                </text>
              )}
              <text x={x + barW / 2} y={chartH + 14} textAnchor="middle" fontSize="10" fill="var(--muted)">
                {d.day.slice(8, 10)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Загрузка по часам: какие часы самые прибыльные */
export function HourHeat({ hours }: { hours: Array<{ hour: number; revenue: number; sessions: number }> }) {
  const max = Math.max(...hours.map((h) => h.revenue), 1);
  return (
    <div className="grid grid-cols-12 gap-1 min-[700px]:grid-cols-24">
      {hours.map((h) => {
        const k = h.revenue / max;
        return (
          <div
            key={h.hour}
            className="grid aspect-square place-items-center rounded-[6px] bg-surface-3 text-[10px] text-muted-foreground"
            title={`${String(h.hour).padStart(2, '0')}:00 — ${formatUZS(h.revenue)}, ${h.sessions} сесс.`}
            style={{ background: h.revenue > 0 ? `rgba(79, 140, 255, ${0.15 + k * 0.85})` : undefined, color: k > 0.55 ? '#fff' : undefined }}
          >
            {h.hour}
          </div>
        );
      })}
    </div>
  );
}
