import { useRef } from 'react';
import { liveSession, sessionForgotten } from '../../../industries/club/stations';
import { formatDuration, formatTime, formatUZS, plural } from '../../../shared/format';
import type { Station } from '../../../industries/club/stations';
import type { Summary } from '../../../shared/types';
import { cn } from '@/lib/utils';
import { calm } from './parts';
import { buttonVariants } from '@/components/ui/button';

export interface AlertItem {
  id: string;
  tone: 'danger' | 'warning' | 'info';
  title: string;
  sub?: string;
  action: string;
  run: () => void;
}

interface Ctx {
  summary: Summary | null;
  stations: Station[];
  now: number;
  can: (p: string) => boolean;
  hasModule: (m: string) => boolean;
  openStation: (id: number) => void;
  go: (to: string) => void;
  openShift: () => void;
}

/** Что требует внимания прямо сейчас — от срочного к спокойному */
const TONE: Record<AlertItem['tone'], string> = { danger: 'before:bg-money-out', warning: 'before:bg-money-debt', info: 'before:bg-primary' };

export function buildAlerts({ summary: sm, stations, now, can, hasModule, openStation, go, openShift }: Ctx): AlertItem[] {
  const out: AlertItem[] = [];
  if (!sm) return out;
  if (hasModule('shifts') && !sm.shift && can('shift.open')) {
    out.push({ id: 'shift', tone: 'info', title: 'Смена не открыта', sub: 'Старт сессий и продажи недоступны', action: 'Открыть', run: openShift });
  }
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
  for (const b of sm.bookings?.upcoming ?? []) {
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
  if (hasModule('debts')) {
    if (sm.debts.unapprovedCount > 0 && can('debts.approve')) {
      out.push({
        id: 'approve',
        tone: 'info',
        title: `${sm.debts.unapprovedCount} ${plural(sm.debts.unapprovedCount, 'погашение ждёт', 'погашения ждут', 'погашений ждут')} утверждения`,
        sub: `на ${formatUZS(sm.debts.unapprovedTotal)}`,
        action: 'Проверить',
        run: () => go('/debtors?tab=approve'),
      });
    }
    if (sm.debts.dueCount > 0 && (can('debts.manage') || can('reports.view'))) {
      out.push({
        id: 'calls',
        tone: 'warning',
        title: `Пора напомнить о долге: ${sm.debts.dueCount} ${plural(sm.debts.dueCount, 'клиент', 'клиента', 'клиентов')}`,
        sub: 'срок возврата наступил',
        action: 'Список',
        run: () => go('/debtors'),
      });
    }
  }
  if (hasModule('bar') && sm.lowStock > 0) {
    out.push({ id: 'stock', tone: 'warning', title: `${sm.lowStock} ${plural(sm.lowStock, 'товар', 'товара', 'товаров')} на исходе`, sub: 'проверьте склад', action: 'Склад', run: () => go('/bar') });
  }
  const rank = { danger: 0, warning: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

/** Лента «Требует внимания»: новые пункты въезжают, у каждого — одна кнопка */
export function AttentionList({ items }: { items: AlertItem[] }) {
  const seen = useRef<Set<string> | null>(null);
  const first = seen.current === null;
  if (first) seen.current = new Set();
  const fresh = new Set(items.filter((a) => !first && !seen.current!.has(a.id)).map((a) => a.id));
  items.forEach((a) => seen.current!.add(a.id));
  if (items.length === 0) return <div className={calm}>Всё спокойно — ничего не горит.</div>;
  return (
    <ul className="flex list-none flex-col gap-2">
      {items.map((a) => (
        <li
          key={a.id}
          className={cn(
            'grid grid-cols-[4px_minmax(0,1fr)_auto] items-center gap-2.5 overflow-hidden rounded-md bg-surface-2 py-2.5 pr-2.5 before:self-stretch before:rounded-r-[4px] before:content-[\'\']',
            TONE[a.tone],
            fresh.has(a.id) && 'animate-slide-in motion-reduce:animate-none',
          )}
        >
          <div className="flex min-w-0 flex-col">
            <b className="text-[14px] leading-[1.25]">{a.title}</b>
            {a.sub && <span className="text-[12.5px] text-muted-foreground">{a.sub}</span>}
          </div>
          <button type="button" data-slot="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={a.run}>
            {a.action}
          </button>
        </li>
      ))}
    </ul>
  );
}
