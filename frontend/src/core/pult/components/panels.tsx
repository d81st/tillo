import { Link } from 'react-router-dom';
import { formatDuration, formatNumber, formatTime, formatUZS, kgText, plural } from '../../../shared/format';
import type { Booking, Summary } from '../../../shared/types';
import type { Report } from '../../reports';
import type { SessionRow, Station } from '../../../industries/club/stations';
import { useAuth } from '../../../shared/auth';
import { useTerms, type Terms } from '../../../shared/industry';
import { cn } from '@/lib/utils';
import { lineLabel, lineRow, lineStack, lineValue } from '../../../shared/ui';
import { CountUp, calm, legend } from './parts';
import { Skeleton } from '@/components/ui/skeleton';

/* ==================== «Только что» ==================== */

export interface ActivityRow {
  kind: 'start' | 'close' | 'cancel' | 'sale' | 'repay' | 'debt' | 'expense' | 'visit_online' | 'visit_cancel' | 'visit_paid';
  at: string;
  place: string | null;
  client: string | null;
  minutes: number | null;
  amount: number | null;
  method: string | null;
  by: string | null;
}

const METHOD: Record<string, string> = { cash: 'наличными', card: 'картой', online: 'онлайн по QR', transfer: 'переводом', debt: 'в долг', mixed: 'частями', membership: 'абонементом' };

function describe(r: ActivityRow, t: Terms): { title: string; detail: string } {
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
      return { title: t.sales, detail: [r.minutes ? `${r.minutes} ${plural(r.minutes, 'позиция', 'позиции', 'позиций')}` : '', [money, how].filter(Boolean).join(' ')].filter(Boolean).join(' · ') };
    case 'repay':
      return { title: 'Погашение долга', detail: [r.client, [money, how].filter(Boolean).join(' ')].filter(Boolean).join(' · ') };
    case 'debt':
      return { title: 'Новый долг', detail: [r.client, money].filter(Boolean).join(' · ') };
    case 'expense':
      return { title: 'Расход', detail: [r.place, money].filter(Boolean).join(' · ') };
    case 'visit_online':
      return { title: 'Запись из Telegram', detail: [r.client, r.place].filter(Boolean).join(' · ') };
    case 'visit_cancel':
      return { title: 'Отмена записи', detail: [r.client, r.place].filter(Boolean).join(' · ') };
    case 'visit_paid':
      return { title: 'Визит оплачен', detail: [r.place, [money, how].filter(Boolean).join(' '), r.client].filter(Boolean).join(' · ') };
  }
}

const KIND_COLOR: Partial<Record<ActivityRow['kind'], string>> = {
  close: 'text-money-in',
  repay: 'text-money-in',
  cancel: 'text-money-out',
  expense: 'text-money-out',
  debt: 'text-money-debt',
  visit_online: 'text-primary',
  visit_cancel: 'text-money-out',
  visit_paid: 'text-money-in',
};

export function ActivityFeed({ rows }: { rows: ActivityRow[] | null }) {
  const t = useTerms();
  if (!rows) return <Skeleton style={{ height: 120 }} />;
  if (rows.length === 0) return <div className={calm}>За последние часы событий нет.</div>;
  return (
    <ul className="flex list-none flex-col">
      {rows.map((r, i) => {
        const d = describe(r, t);
        return (
          <li key={`${r.kind}-${r.at}-${i}`} className="grid grid-cols-[44px_minmax(0,1fr)] gap-2.5 border-t border-border py-2 text-[13px] first:border-t-0 first:pt-0">
            <time className="pt-px font-mono text-[12px] font-bold tracking-[-0.01em] text-faint tabular-nums">{formatTime(r.at)}</time>
            <span>
              <b className={KIND_COLOR[r.kind]}>{d.title}</b>
              {d.detail ? ` · ${d.detail}` : ''}
              {r.by && <small className="text-faint"> — {r.by}</small>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/* ==================== Брони и игры за день ==================== */

/** Рабочий день клуба: от открытия до закрытия (закрытие после полуночи — уже завтра) */
export function businessDayWindow(openTime: string, closeTime: string, now: number): { from: number; to: number } {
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

/** Полосы на дорожке стола: прошедшие игры, идущая (просрочена / на паузе), брони */
const TL = {
  past: 'bg-[#2a3446] text-transparent',
  now: 'bg-[rgba(79,140,255,0.6)] text-foreground',
  over: 'bg-[rgba(255,93,93,0.65)] text-foreground',
  pause: 'bg-[rgba(162,141,255,0.55)] text-foreground',
  book: 'border border-dashed border-money-debt bg-[rgba(242,179,61,0.12)] text-money-debt',
};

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
      <div
        key={key}
        className={cn('absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px] px-1.5 text-[11px] leading-4 font-bold text-ellipsis whitespace-nowrap', cls)}
        style={{ left: `${l.toFixed(2)}%`, width: `${(r - l).toFixed(2)}%` }} title={label}>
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
    <div className="overflow-x-auto overflow-y-hidden py-[3px]">
      <div className="grid min-w-[560px] grid-cols-[96px_minmax(0,1fr)] gap-y-[5px] text-[12px] lg:grid-cols-[170px_minmax(0,1fr)]">
        <div className="relative col-start-2 h-[18px] font-mono text-[11px] font-bold tracking-[-0.01em] text-faint tabular-nums">
          {hours.map((t) => (
            <span key={t} className="absolute [transform:translateX(-50%)] whitespace-nowrap" style={{ left: `${pc(t).toFixed(2)}%` }}>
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
            <div className="contents" key={st.id}>
              <div className="self-center truncate pr-2 font-bold text-muted-foreground">{st.name}</div>
              <div className="relative h-[22px] rounded-[6px] bg-surface-2">
                {sessions
                  .filter((s) => s.stationId === st.id && s.endedAt && s.status === 'closed')
                  .map((s) => block(new Date(s.startedAt).getTime(), new Date(s.endedAt!).getTime(), TL.past, '', `s${s.id}`))}
                {a && block(new Date(a.startedAt).getTime(), curEnd, a.pausedAt ? TL.pause : overdue ? TL.over : TL.now, a.customerName || '', `a${a.id}`)}
                {bookings
                  .filter((b) => b.stationId === st.id && (b.status === 'booked' || b.status === 'no_show'))
                  .map((b) =>
                    block(new Date(b.startsAt).getTime(), new Date(b.endsAt).getTime(), b.status === 'no_show' ? `${TL.book} opacity-45 line-through` : TL.book, b.customerName, `b${b.id}`),
                  )}
                {nowPos !== null && <div className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-[2px] bg-money-out shadow-[0_0_8px_var(--out)]" style={{ left: `${nowPos.toFixed(2)}%` }} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const sw = 'inline-block size-3 rounded-[4px]';

export function TimelineLegend() {
  return (
    <span className={legend}>
      <span><i className={cn(sw, TL.past)} />были</span>
      <span><i className={cn(sw, TL.now)} />идёт</span>
      <span><i className={cn(sw, TL.book)} />бронь</span>
      <span><i className="inline-block h-3 w-[3px] rounded-[4px] bg-money-out" />сейчас</span>
    </span>
  );
}

/* ==================== Деньги ==================== */

/** Крупная сумма панели и подпись под ней */
const big = 'font-mono text-[30px] leading-[1.1] font-extrabold tracking-[-0.01em] tabular-nums';
const cap = 'text-[12px] text-muted-foreground';
const split = 'mt-1.5 flex h-3 overflow-hidden rounded-[99px] bg-surface-2 [&>i]:block [&>i]:h-full [&>i]:[transition:width_0.8s]';
const splitLegend =
  'flex flex-wrap justify-between gap-2.5 text-[12.5px] text-muted-foreground [&_b]:text-foreground [&_b]:tabular-nums [&_i]:inline-block [&_i]:size-[9px] [&_i]:rounded-[3px] [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5';
const SW = { time: 'bg-primary', services: 'bg-pause', rooms: 'bg-[var(--muted)]', bar: 'bg-money-debt', cash: 'bg-money-in', card: 'bg-money-card' };

export function MoneyToday({ r }: { r: Report }) {
  const t = useTerms();
  const { hasModule } = useAuth();
  const rev = Math.max(1, r.kpi.revenue);
  const inTotal = Math.max(1, r.cash.totalIn + r.card.totalIn);
  return (
    <div>
      <div className={cn(big, 'text-money-in')}>
        <CountUp value={r.kpi.netProfit} />
      </div>
      <div className={cap}>чистая прибыль: выручка − расходы − {t.cost.toLowerCase()}</div>
      <div className={split}>
        <i style={{ width: `${(r.directions.timeRevenue / rev) * 100}%` }} className={SW.time} />
        <i style={{ width: `${((r.directions.servicesRevenue ?? 0) / rev) * 100}%` }} className={SW.services} />
        <i style={{ width: `${((r.directions.roomsRevenue ?? 0) / rev) * 100}%` }} className={SW.rooms} />
        <i style={{ width: `${(r.directions.barRevenue / rev) * 100}%` }} className={SW.bar} />
      </div>
      <div className={splitLegend}>
        {(r.directions.timeRevenue > 0 || hasModule('stations')) && <span><i className={SW.time} />Время <b>{formatNumber(r.directions.timeRevenue)}</b></span>}
        {(r.directions.servicesRevenue ?? 0) > 0 && <span><i className={SW.services} />Услуги <b>{formatNumber(r.directions.servicesRevenue ?? 0)}</b></span>}
        {(r.directions.roomsRevenue ?? 0) > 0 && <span><i className={SW.rooms} />Номера <b>{formatNumber(r.directions.roomsRevenue ?? 0)}</b></span>}
        <span><i className={SW.bar} />{t.sales} <b>{formatNumber(r.directions.barRevenue)}</b></span>
      </div>
      <div className={split}>
        <i style={{ width: `${(r.cash.totalIn / inTotal) * 100}%` }} className={SW.cash} />
        <i style={{ width: `${(r.card.totalIn / inTotal) * 100}%` }} className={SW.card} />
      </div>
      <div className={splitLegend}>
        <span><i className={SW.cash} />Наличные <b>{formatNumber(r.cash.totalIn)}</b></span>
        <span><i className={SW.card} />Карта <b>{formatNumber(r.card.totalIn)}</b></span>
      </div>
      <div className={cn(lineStack, 'mt-3')}>
        <div {...lineRow()}><span className={lineLabel}>Выручка</span><span className={lineValue}>{formatUZS(r.kpi.revenue)}</span></div>
        {r.directions.expenses > 0 && <div {...lineRow()}><span className={lineLabel}>Расходы</span><span className={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(r.directions.expenses)}</span></div>}
        {r.directions.cogs > 0 && <div {...lineRow()}><span className={lineLabel}>{t.cost}</span><span className={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(r.directions.cogs)}</span></div>}
      </div>
    </div>
  );
}

/* ==================== Выручка по часам ==================== */

const ax = 'fill-faint text-[9px] font-bold';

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
  // Без выручки (или пока она мала) округление даёт одинаковые отметки — оставляем только разные
  const ticks = [...new Set([0, max / 2.24, max / 1.12].map((v) => Math.round(v / 1000) * 1000))];
  const label = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')}м` : `${Math.round(v / 1000)}к`);
  const nowIdx = hours.indexOf(nowHour);
  return (
    <svg className="block h-auto w-full" viewBox="0 0 324 132" role="img" aria-label="Выручка по часам: сегодня и вчера">
      {ticks.map((v) => (
        <g key={v}>
          <line className="stroke-border stroke-1" x1={X0} x2={X1} y1={yy(v)} y2={yy(v)} />
          <text className={ax} x={X0 - 6} y={yy(v) + 3} textAnchor="end">
            {label(v)}
          </text>
        </g>
      ))}
      {tv.map((v, i) => (
        <rect key={i} className={i === nowIdx ? 'fill-primary' : 'fill-[rgba(79,140,255,0.55)]'} x={X0 + i * bw + bw * 0.18} y={yy(v)} width={bw * 0.64} height={Math.max(0, Y1 - yy(v))} rx={2.5}>
          <title>{`${String(hours[i]).padStart(2, '0')}:00 — ${formatUZS(v)}`}</title>
        </rect>
      ))}
      {hours.map((h, i) =>
        i % Math.ceil(hours.length / 8) === 0 ? (
          <text key={h} className={ax} x={X0 + i * bw + bw / 2} y={Y1 + 14} textAnchor="middle">
            {h}
          </text>
        ) : null,
      )}
      {yesterday && (
        <>
          <path className="fill-none stroke-money-debt stroke-[1.6] [stroke-dasharray:3_3]" d={yv.map((v, i) => `${i ? 'L' : 'M'}${(X0 + i * bw + bw / 2).toFixed(1)} ${yy(v).toFixed(1)}`).join(' ')} />
          {yv.map((v, i) => (
            <circle key={i} className="fill-money-debt" cx={X0 + i * bw + bw / 2} cy={yy(v)} r={2} />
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

const tags = 'mt-1 flex flex-wrap gap-1.5';
const tag = 'rounded-[99px] bg-surface-2 px-[9px] py-1 text-[12px] font-bold text-muted-foreground no-underline';
const tagRed = 'bg-[var(--out-soft)] text-money-out';
const tagAmber = 'bg-[var(--debt-soft)] text-money-debt';

export function DebtsPanel({ sm, calls, canApprove }: { sm: Summary; calls: CallRow[] | null; canApprove: boolean }) {
  return (
    <div>
      <div className={cn(big, 'text-money-debt')}>
        <CountUp value={sm.debts.total} />
      </div>
      <div className={cap}>должны клиенты, всего</div>
      <div className={tags}>
        <span className={tag}>
          {sm.debts.customers} {plural(sm.debts.customers, 'клиент', 'клиента', 'клиентов')}
        </span>
        {sm.debts.dueCount > 0 && <span className={cn(tag, tagRed)}>{sm.debts.dueCount} — пора напомнить</span>}
        {canApprove && sm.debts.unapprovedCount > 0 && <span className={cn(tag, tagAmber)}>{sm.debts.unapprovedCount} ждут утверждения</span>}
      </div>
      {calls && calls.length > 0 && (
        <ul className="mt-2.5 flex list-none flex-col gap-1.5">
          {calls.slice(0, 3).map((c) => (
            <li key={c.customerId} className="flex items-center gap-2.5 rounded-md bg-surface-2 px-2.5 py-2">
              <Link to="/debtors" className="flex min-w-0 flex-1 flex-col text-inherit no-underline">
                <b className="text-[14px]">{c.name}</b>
                <span className="text-[12px] text-muted-foreground">{c.overdueDays > 0 ? `просрочка ${c.overdueDays} ${plural(c.overdueDays, 'день', 'дня', 'дней')}` : 'срок сегодня'}</span>
              </Link>
              <span className="font-extrabold text-money-debt tabular-nums">{formatNumber(c.balance)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ==================== Бар ==================== */

export function BarToday({ top, lowStock }: { top: Report['topProducts']; lowStock: number }) {
  const terms = useTerms();
  const max = Math.max(1, ...top.map((t) => t.revenue));
  return (
    <div>
      {top.length === 0 ? (
        <div className={calm}>{terms.sales === 'Бар' ? 'Сегодня продаж бара ещё не было.' : 'Сегодня продаж ещё не было.'}</div>
      ) : (
        <ul className="flex list-none flex-col gap-2">
          {top.slice(0, 5).map((t) => (
            <li key={t.name} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 text-[13.5px]">
              <span>
                {t.name} <small className="text-muted-foreground">· {t.qtyUnit === 1000 ? `${kgText(t.qty)} кг` : `${t.qty} шт.`}</small>
              </span>
              <span className="tabular-nums">{formatNumber(t.revenue)}</span>
              <span className="col-span-full h-1.5 overflow-hidden rounded-[99px] bg-surface-2">
                <i
                  className="block h-full rounded-[99px] bg-[linear-gradient(90deg,rgba(79,140,255,0.5),var(--accent))] [transition:width_0.8s]"
                  style={{ width: `${(t.revenue / max) * 100}%` }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      {lowStock > 0 && (
        <div className={tags}>
          <Link to="/bar" className={cn(tag, tagAmber)}>
            {lowStock} {plural(lowStock, 'товар', 'товара', 'товаров')} на исходе
          </Link>
        </div>
      )}
    </div>
  );
}
