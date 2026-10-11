import { Link } from 'react-router-dom';
import { formatDuration, formatNumber, formatTime, formatUZS, plural } from '../../shared/format';
import type { Booking, Report, SessionRow, Station, Summary } from '../../shared/types';
import { CountUp } from './parts';

/* ==================== «Только что» ==================== */

export interface ActivityRow {
  kind: 'start' | 'close' | 'cancel' | 'sale' | 'repay' | 'debt' | 'expense';
  at: string;
  place: string | null;
  client: string | null;
  minutes: number | null;
  amount: number | null;
  method: string | null;
  by: string | null;
}

const METHOD: Record<string, string> = { cash: 'наличными', card: 'картой', transfer: 'переводом', debt: 'в долг', mixed: 'частями' };

function describe(r: ActivityRow): { title: string; detail: string } {
  const money = r.amount !== null ? formatUZS(r.amount) : '';
  const how = r.method ? METHOD[r.method] ?? '' : '';
  switch (r.kind) {
    case 'start':
      return { title: 'Старт', detail: [r.place, r.minutes ? formatDuration(r.minutes) : 'без лимита', r.client].filter(Boolean).join(' · ') };
    case 'close':
      return { title: 'Оплата', detail: [r.place, [money, how].filter(Boolean).join(' '), r.client].filter(Boolean).join(' · ') };
    case 'cancel':
      return { title: 'Отмена', detail: [r.place, r.client].filter(Boolean).join(' · ') };
    case 'sale':
      return { title: 'Бар', detail: [r.minutes ? `${r.minutes} ${plural(r.minutes, 'позиция', 'позиции', 'позиций')}` : '', [money, how].filter(Boolean).join(' ')].filter(Boolean).join(' · ') };
    case 'repay':
      return { title: 'Погашение долга', detail: [r.client, [money, how].filter(Boolean).join(' ')].filter(Boolean).join(' · ') };
    case 'debt':
      return { title: 'Новый долг', detail: [r.client, money].filter(Boolean).join(' · ') };
    case 'expense':
      return { title: 'Расход', detail: [r.place, money].filter(Boolean).join(' · ') };
  }
}

export function ActivityFeed({ rows }: { rows: ActivityRow[] | null }) {
  if (!rows) return <div className="skeleton" style={{ height: 120 }} />;
  if (rows.length === 0) return <div className="dash-calm">За последние часы событий нет.</div>;
  return (
    <ul className="dash-log">
      {rows.map((r, i) => {
        const d = describe(r);
        return (
          <li key={`${r.kind}-${r.at}-${i}`}>
            <time>{formatTime(r.at)}</time>
            <span>
              <b className={`dash-log-${r.kind}`}>{d.title}</b>
              {d.detail ? ` · ${d.detail}` : ''}
              {r.by && <small> — {r.by}</small>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/* ==================== Брони и игры за день ==================== */

/** Рабочий день клуба: от открытия до закрытия (закрытие после полуночи — уже завтра) */
export function clubDayWindow(openTime: string, closeTime: string, now: number): { from: number; to: number } {
  const at = (base: Date, hm: string) => {
    const [h, m] = hm.split(':').map(Number);
    const d = new Date(base);
    d.setHours(h || 0, m || 0, 0, 0);
    return d.getTime();
  };
  const today = new Date(now);
  let from = at(today, openTime || '10:00');
  let to = at(today, closeTime || '02:00');
  if (to <= from) to += 86400000;
  // Ночь после полуночи до закрытия — это ещё вчерашний день клуба
  if (now < from && now < to - 86400000) {
    from -= 86400000;
    to -= 86400000;
  }
  return { from, to };
}

export function DayTimeline({
  stations,
  sessions,
  bookings,
  window: win,
  now,
}: {
  stations: Station[];
  sessions: SessionRow[];
  bookings: Booking[];
  window: { from: number; to: number };
  now: number;
}) {
  const span = win.to - win.from;
  const pc = (t: number) => ((Math.min(Math.max(t, win.from), win.to) - win.from) / span) * 100;
  const block = (a: number, b: number, cls: string, label: string, key: string) => {
    const l = pc(a);
    const r = pc(b);
    if (r - l <= 0) return null;
    return (
      <div key={key} className={`tl-b ${cls}`} style={{ left: `${l.toFixed(2)}%`, width: `${(r - l).toFixed(2)}%` }} title={label}>
        {label}
      </div>
    );
  };
  const hours: number[] = [];
  const startHour = new Date(win.from);
  startHour.setMinutes(0, 0, 0);
  for (let t = startHour.getTime() + 3600000; t < win.to; t += 2 * 3600000) hours.push(t);
  const nowPos = now >= win.from && now <= win.to ? pc(now) : null;

  return (
    <div className="tl-scroll">
      <div className="tl">
        <div className="tl-hours">
          {hours.map((t) => (
            <span key={t} style={{ left: `${pc(t).toFixed(2)}%` }}>
              {formatTime(new Date(t))}
            </span>
          ))}
        </div>
        {stations.map((st) => {
          const a = st.activeSession;
          let curEnd = now;
          if (a?.plannedMinutes) {
            const paused = a.pausedSeconds * 1000 + (a.pausedAt ? Math.max(0, now - new Date(a.pausedAt).getTime()) : 0);
            curEnd = Math.max(now, new Date(a.startedAt).getTime() + a.plannedMinutes * 60000 + paused);
          }
          const overdue = !!a?.plannedMinutes && curEnd === now && now > new Date(a.startedAt).getTime() + a.plannedMinutes * 60000;
          return (
            <div className="tl-row" key={st.id}>
              <div className="tl-name">{st.name}</div>
              <div className="tl-track">
                {sessions
                  .filter((s) => s.stationId === st.id && s.endedAt && s.status === 'closed')
                  .map((s) => block(new Date(s.startedAt).getTime(), new Date(s.endedAt!).getTime(), 'tl-past', '', `s${s.id}`))}
                {a && block(new Date(a.startedAt).getTime(), curEnd, `tl-now ${a.pausedAt ? 'tl-pause' : overdue ? 'tl-over' : ''}`, a.customerName || '', `a${a.id}`)}
                {bookings
                  .filter((b) => b.stationId === st.id && (b.status === 'booked' || b.status === 'no_show'))
                  .map((b) =>
                    block(new Date(b.startsAt).getTime(), new Date(b.endsAt).getTime(), b.status === 'no_show' ? 'tl-book tl-noshow' : 'tl-book', b.customerName, `b${b.id}`),
                  )}
                {nowPos !== null && <div className="tl-line" style={{ left: `${nowPos.toFixed(2)}%` }} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TimelineLegend() {
  return (
    <span className="dash-legend">
      <span><i className="tl-sw tl-past" />были</span>
      <span><i className="tl-sw tl-now" />идёт</span>
      <span><i className="tl-sw tl-book" />бронь</span>
      <span><i className="tl-sw tl-line-sw" />сейчас</span>
    </span>
  );
}

/* ==================== Деньги ==================== */

export function MoneyToday({ r }: { r: Report }) {
  const rev = Math.max(1, r.kpi.revenue);
  const inTotal = Math.max(1, r.cash.totalIn + r.card.totalIn);
  return (
    <div className="dash-money">
      <div className="dash-big dash-in">
        <CountUp value={r.kpi.netProfit} />
      </div>
      <div className="dash-cap">чистая прибыль: выручка − расходы − себестоимость бара</div>
      <div className="dash-split">
        <i style={{ width: `${(r.directions.timeRevenue / rev) * 100}%` }} className="sw-time" />
        <i style={{ width: `${(r.directions.barRevenue / rev) * 100}%` }} className="sw-bar" />
      </div>
      <div className="dash-split-legend">
        <span><i className="sw-time" />Время <b>{formatNumber(r.directions.timeRevenue)}</b></span>
        <span><i className="sw-bar" />Бар <b>{formatNumber(r.directions.barRevenue)}</b></span>
      </div>
      <div className="dash-split">
        <i style={{ width: `${(r.cash.totalIn / inTotal) * 100}%` }} className="sw-cash" />
        <i style={{ width: `${(r.card.totalIn / inTotal) * 100}%` }} className="sw-card" />
      </div>
      <div className="dash-split-legend">
        <span><i className="sw-cash" />Наличные <b>{formatNumber(r.cash.totalIn)}</b></span>
        <span><i className="sw-card" />Карта <b>{formatNumber(r.card.totalIn)}</b></span>
      </div>
      <div className="lines mt">
        <div className="line"><span className="line-label">Выручка</span><span className="line-value">{formatUZS(r.kpi.revenue)}</span></div>
        {r.directions.expenses > 0 && <div className="line"><span className="line-label">Расходы</span><span className="line-value money-out">−{formatUZS(r.directions.expenses)}</span></div>}
        {r.directions.cogs > 0 && <div className="line"><span className="line-label">Себестоимость бара</span><span className="line-value money-out">−{formatUZS(r.directions.cogs)}</span></div>}
      </div>
    </div>
  );
}

/* ==================== Выручка по часам ==================== */

export function HourlyChart({ today, yesterday, hours, nowHour }: { today: Report['byHour']; yesterday: Report['byHour'] | null; hours: number[]; nowHour: number }) {
  const t = new Map(today.map((h) => [h.hour, h.revenue]));
  const y = new Map((yesterday ?? []).map((h) => [h.hour, h.revenue]));
  const tv = hours.map((h) => t.get(h) ?? 0);
  const yv = hours.map((h) => y.get(h) ?? 0);
  const max = Math.max(1, ...tv, ...(yesterday ? yv : [])) * 1.12;
  const X0 = 40;
  const X1 = 316;
  const Y0 = 8;
  const Y1 = 110;
  const bw = (X1 - X0) / Math.max(1, hours.length);
  const yy = (v: number) => Y1 - (v / max) * (Y1 - Y0);
  const ticks = [0, max / 2.24, max / 1.12].map((v) => Math.round(v / 1000) * 1000);
  const label = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')}м` : `${Math.round(v / 1000)}к`);
  const nowIdx = hours.indexOf(nowHour);
  return (
    <svg className="dash-chart" viewBox="0 0 324 132" role="img" aria-label="Выручка по часам: сегодня и вчера">
      {ticks.map((v) => (
        <g key={v}>
          <line className="dash-gl" x1={X0} x2={X1} y1={yy(v)} y2={yy(v)} />
          <text className="dash-ax" x={X0 - 6} y={yy(v) + 3} textAnchor="end">
            {label(v)}
          </text>
        </g>
      ))}
      {tv.map((v, i) => (
        <rect key={i} className={i === nowIdx ? 'dash-bar-now' : 'dash-bar'} x={X0 + i * bw + bw * 0.18} y={yy(v)} width={bw * 0.64} height={Math.max(0, Y1 - yy(v))} rx={2.5}>
          <title>{`${String(hours[i]).padStart(2, '0')}:00 — ${formatUZS(v)}`}</title>
        </rect>
      ))}
      {hours.map((h, i) =>
        i % Math.ceil(hours.length / 8) === 0 ? (
          <text key={h} className="dash-ax" x={X0 + i * bw + bw / 2} y={Y1 + 14} textAnchor="middle">
            {h}
          </text>
        ) : null,
      )}
      {yesterday && (
        <>
          <path className="dash-yline" d={yv.map((v, i) => `${i ? 'L' : 'M'}${(X0 + i * bw + bw / 2).toFixed(1)} ${yy(v).toFixed(1)}`).join(' ')} />
          {yv.map((v, i) => (
            <circle key={i} className="dash-ydot" cx={X0 + i * bw + bw / 2} cy={yy(v)} r={2} />
          ))}
        </>
      )}
    </svg>
  );
}

/* ==================== Долги ==================== */

export interface CallRow {
  customerId: number;
  name: string;
  balance: number;
  overdueDays: number;
}

export function DebtsPanel({ sm, calls, canApprove }: { sm: Summary; calls: CallRow[] | null; canApprove: boolean }) {
  return (
    <div>
      <div className="dash-big dash-debt">
        <CountUp value={sm.debts.total} />
      </div>
      <div className="dash-cap">должны клиенты, всего</div>
      <div className="dash-tags">
        <span className="dash-tag">
          {sm.debts.customers} {plural(sm.debts.customers, 'клиент', 'клиента', 'клиентов')}
        </span>
        {sm.debts.dueCount > 0 && <span className="dash-tag is-red">{sm.debts.dueCount} — пора напомнить</span>}
        {canApprove && sm.debts.unapprovedCount > 0 && <span className="dash-tag is-amber">{sm.debts.unapprovedCount} ждут утверждения</span>}
      </div>
      {calls && calls.length > 0 && (
        <ul className="dash-calls">
          {calls.slice(0, 3).map((c) => (
            <li key={c.customerId}>
              <Link to="/debtors">
                <b>{c.name}</b>
                <span>{c.overdueDays > 0 ? `просрочка ${c.overdueDays} ${plural(c.overdueDays, 'день', 'дня', 'дней')}` : 'срок сегодня'}</span>
              </Link>
              <span className="dash-calls-sum">{formatNumber(c.balance)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ==================== Бар ==================== */

export function BarToday({ top, lowStock }: { top: Report['topProducts']; lowStock: number }) {
  const max = Math.max(1, ...top.map((t) => t.revenue));
  return (
    <div>
      {top.length === 0 ? (
        <div className="dash-calm">Сегодня продаж бара ещё не было.</div>
      ) : (
        <ul className="dash-top">
          {top.slice(0, 5).map((t) => (
            <li key={t.name}>
              <span>
                {t.name} <small>· {t.qty} шт.</small>
              </span>
              <span className="num">{formatNumber(t.revenue)}</span>
              <span className="dash-top-bar">
                <i style={{ width: `${(t.revenue / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {lowStock > 0 && (
        <div className="dash-tags">
          <Link to="/bar" className="dash-tag is-amber">
            {lowStock} {plural(lowStock, 'товар', 'товара', 'товаров')} на исходе
          </Link>
        </div>
      )}
    </div>
  );
}
