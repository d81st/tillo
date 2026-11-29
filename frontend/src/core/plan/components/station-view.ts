import type { Booking } from '../../../shared/types';
import { formatClock, formatNumber, formatTime } from '../../../shared/format';
import type { Station } from '../../../industries/club/stations';
// Не через вход раздела: «stations» отдаёт карту, а карта пользуется этим расчётом — иначе круг загрузки
import { liveSession } from '../../../industries/club/stations/stations.billing';
import type { MapStatus } from './PlanShapes';

interface View {
  status: MapStatus;
  time: string;
  sub: string;
  frac: number;
}

/** Ближайшая бронь точки, если клиент придёт в ближайшие 30 минут или уже ждём */
function soonBooking(st: Station, bookings: Booking[], now: number): Booking | null {
  const b = bookings
    .filter((x) => x.stationId === st.id)
    .sort((x, y) => x.startsAt.localeCompare(y.startsAt))[0];
  if (!b) return null;
  return b.waiting || new Date(b.startsAt).getTime() - now <= 30 * 60000 ? b : null;
}

/** Состояние точки на плане и в сводке пульта */
export function stationView(st: Station, now: number, bookings: Booking[]): View {
  const a = st.activeSession;
  if (!a) {
    const b = soonBooking(st, bookings, now);
    if (b) return { status: 'soon', time: `бронь ${formatTime(b.startsAt)}`, sub: b.customerName, frac: 1 };
    return { status: 'free', time: `${formatNumber(st.hourlyRate)}/ч`, sub: 'свободен', frac: 0 };
  }
  const live = liveSession(a, now);
  const rem = live.remainingSeconds;
  const limited = rem !== null;
  const time = limited ? (live.timeUp ? `+${formatClock(-rem)}` : formatClock(rem)) : formatClock(live.billableSeconds);
  const status: MapStatus = live.paused ? 'paused' : live.timeUp ? 'up' : live.warn ? 'ending' : 'busy';
  const frac = limited && a.plannedMinutes ? Math.max(0, Math.min(1, rem / (a.plannedMinutes * 60))) : 1;
  const who = a.customerName || '';
  const sub = live.paused ? (who ? `пауза · ${who}` : 'пауза') : who || (limited ? '' : 'без лимита');
  return { status, time, sub, frac };
}
