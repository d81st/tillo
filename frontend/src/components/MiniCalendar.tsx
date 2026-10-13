import { usePolling } from '../shared/hooks';
import { api } from '../shared/api';
import { Icon } from '../shared/icons';
import { todayISO } from '../shared/format';

interface MonthResp {
  month: string;
  days: Array<{ date: string; booked: number; done: number }>;
}

const WEEK = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * Мини-календарь месяца: точки — дни с бронями (синие — ждём, серые — прошли).
 * Месяц листается стрелками; нажатие на день открывает его брони.
 */
export default function MiniCalendar({
  value,
  onChange,
  month,
  onMonth,
  rev = 0,
}: {
  value: string;
  onChange: (date: string) => void;
  month: string;
  onMonth: (m: string) => void;
  /** Меняется после правки броней — перечитать точки */
  rev?: number;
}) {
  const [y, m] = month.split('-').map(Number);
  const data = usePolling(() => api<MonthResp>(`/api/bookings/month?month=${month}`), 60000, [month, rev]);
  const counts = new Map((data.data?.month === month ? data.data.days : []).map((d) => [d.date, d]));
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // понедельник — первый день недели
  const daysIn = new Date(y, m, 0).getDate();
  const today = todayISO();
  const shift = (k: number) => {
    const d = new Date(y, m - 1 + k, 1);
    onMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const cells: Array<string | null> = [...Array.from({ length: lead }, () => null), ...Array.from({ length: daysIn }, (_, i) => iso(y, m - 1, i + 1))];

  return (
    <div className="mcal">
      <div className="mcal-head">
        <button type="button" className="icon-btn" aria-label="Предыдущий месяц" onClick={() => shift(-1)}>
          <Icon name="chevronLeft" size={20} />
        </button>
        <b>
          {MONTHS[m - 1]} {y}
        </b>
        <button type="button" className="icon-btn" aria-label="Следующий месяц" onClick={() => shift(1)}>
          <Icon name="chevronRight" size={20} />
        </button>
      </div>
      <div className="mcal-grid" role="grid" aria-label={`${MONTHS[m - 1]} ${y}`}>
        {WEEK.map((w, i) => (
          <span key={w} className={`mcal-wd ${i >= 5 ? 'is-weekend' : ''}`}>
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />;
          const c = counts.get(d);
          const n = (c?.booked ?? 0) + (c?.done ?? 0);
          const dots = Math.min(3, n);
          return (
            <button
              key={d}
              type="button"
              className={`mcal-day ${d === value ? 'is-selected' : ''} ${d === today ? 'is-today' : ''} ${d < today ? 'is-past' : ''}`}
              aria-pressed={d === value}
              aria-label={`${Number(d.slice(8))} ${MONTHS[m - 1].toLowerCase()}${n ? `, броней: ${n}` : ''}`}
              onClick={() => onChange(d)}
            >
              <span>{Number(d.slice(8))}</span>
              <span className="mcal-dots" aria-hidden>
                {Array.from({ length: dots }, (_, k) => (
                  <i key={k} className={k < (c?.booked ?? 0) ? 'is-booked' : ''} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
