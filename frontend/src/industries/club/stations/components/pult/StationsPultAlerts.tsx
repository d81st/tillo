import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDuration, formatTime } from '../../../../../shared/format';
import { useSummary } from '../../../../../shared/summary';
import type { AlertItem, PultCtx } from '../../../../../shared/screens';
import { liveSession, sessionForgotten } from '../../stations.billing';
import { useLiveStations } from '../../stations.live';

/** Пульт, «Требует внимания»: время вышло, забытая сессия, скоро конец, опаздывает бронь, бронь на занятый стол */
export default function StationsPultAlerts({ now, open, report }: PultCtx & { report(items: AlertItem[]): void }) {
  const go = useNavigate();
  const { summary: sm } = useSummary();
  const stations = (useLiveStations().data ?? []).filter((s) => s.isActive);
  const out: AlertItem[] = [];
  const openStation = (id: number) => open('station', id);
  for (const st of stations) {
    const a = st.activeSession;
    if (!a) continue;
    const live = liveSession(a, now);
    const long = sessionForgotten(a, now);
    if (live.timeUp) {
      const over = Math.floor(-(live.remainingSeconds ?? 0) / 60);
      out.push({ id: `up-${a.id}`, tone: 'danger', title: `Время вышло · ${st.name}`, sub: `+${formatDuration(over)}${a.customerName ? ` · ${a.customerName}` : ''}`, action: 'Открыть', run: () => openStation(st.id) });
    } else if (long.forgotten) {
      out.push({
        id: `long-${a.id}`,
        tone: 'danger',
        title: `${long.overDay ? 'Больше суток' : 'Дольше 6 часов'} · ${st.name}`,
        sub: `сессия идёт ${formatDuration(long.elapsedMin)}${a.customerName ? ` · ${a.customerName}` : ''} — не забыли закрыть?`,
        action: 'Открыть',
        run: () => openStation(st.id),
      });
    } else if (live.warn && !live.paused) {
      const left = Math.ceil((live.remainingSeconds ?? 0) / 60);
      out.push({ id: `end-${a.id}`, tone: 'warning', title: `Скоро конец · ${st.name}`, sub: `осталось ${left} мин${a.customerName ? ` · ${a.customerName}` : ''}`, action: 'Открыть', run: () => openStation(st.id) });
    }
  }
  for (const b of sm?.bookings?.upcoming ?? []) {
    const mins = Math.ceil((new Date(b.startsAt).getTime() - now) / 60000);
    const busy = stations.some((s) => s.id === b.stationId && s.activeSession);
    if (b.late) {
      out.push({ id: `bk-${b.id}`, tone: 'danger', title: `Опаздывает · ${b.stationName}`, sub: `${b.customerName}, бронь на ${formatTime(b.startsAt)}`, action: 'Брони', run: () => go('/bookings') });
    } else if (b.waiting || mins <= 30) {
      out.push({
        id: `bk-${b.id}`,
        tone: busy ? 'danger' : 'warning',
        title: `Бронь в ${formatTime(b.startsAt)} · ${b.stationName}`,
        sub: `${b.customerName}${b.waiting ? ' · ждём клиента' : ` · через ${Math.max(0, mins)} мин`}${busy ? ' · стол ещё занят' : ''}`,
        action: 'Открыть',
        run: () => openStation(b.stationId),
      });
    }
  }
  // Пульт пересобирает список, только когда пункты изменились
  const sig = out.map((a) => `${a.id}|${a.tone}|${a.title}|${a.sub}`).join('\n');
  const last = useRef<string | null>(null);
  const items = useRef(out);
  items.current = out;
  useEffect(() => {
    if (last.current === sig) return;
    last.current = sig;
    report(items.current);
  }, [sig, report]);
  useEffect(() => () => report([]), [report]);
  return null;
}
