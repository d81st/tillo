/** @jsxImportSource solid-js */
import { createEffect, createMemo, onCleanup } from 'solid-js';
import { formatDuration, formatTime } from '../../../../../shared/format';
import type { AlertItem, PultCtx } from '../../../../../shared/screens';
import { useNavigate } from '../../../../../solid/shared/router';
import { useSummary } from '../../../../../solid/shared/summary';
import { liveSession, sessionForgotten } from '../../stations.billing';
import { useLiveStations } from '../../stations.live';

/**
 * Пульт, «Требует внимания» (как StationsPultAlerts.tsx): время вышло, забытая сессия, скоро конец, опаздывает бронь,
 * бронь на занятый стол. Точки — общий живой запрос пульта; пункты пересобираются каждые 5 секунд, а пульту
 * сообщаются, только когда изменились.
 */
export default function StationsPultAlerts(props: PultCtx & { report(items: AlertItem[]): void }) {
  const go = useNavigate();
  const sm = useSummary();
  const live = useLiveStations();
  const items = createMemo(
    () => {
      const now = props.now;
      const stations = (live.data() ?? []).filter((s) => s.isActive);
      const out: AlertItem[] = [];
      const openStation = (id: number) => props.open('station', id);
      for (const st of stations) {
        const a = st.activeSession;
        if (!a) continue;
        const l = liveSession(a, now);
        const long = sessionForgotten(a, now);
        if (l.timeUp) {
          const over = Math.floor(-(l.remainingSeconds ?? 0) / 60);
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
        } else if (l.warn && !l.paused) {
          const left = Math.ceil((l.remainingSeconds ?? 0) / 60);
          out.push({ id: `end-${a.id}`, tone: 'warning', title: `Скоро конец · ${st.name}`, sub: `осталось ${left} мин${a.customerName ? ` · ${a.customerName}` : ''}`, action: 'Открыть', run: () => openStation(st.id) });
        }
      }
      for (const b of sm()?.bookings?.upcoming ?? []) {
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
      return out;
    },
    [],
    // Пульт пересобирает список, только когда пункты изменились
    { equals: (a, b) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.tone === b[i].tone && x.title === b[i].title && x.sub === b[i].sub) },
  );
  createEffect(() => props.report(items()));
  onCleanup(() => props.report([]));
  return null;
}
