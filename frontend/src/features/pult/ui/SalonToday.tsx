import { formatTime, plural } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Badge } from '../../../shared/ui/index';
import type { SalonMaster, Visit } from '../../../shared/types';
import { cn } from '@/lib/utils';

const minsOf = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
const hhmm = (t: number) => new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const nowHHMM = (now: number) => hhmm(now);

const stat = 'flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-surface-2 px-3 py-2 text-left hover:border-border-strong';

/**
 * Пульт салона: сколько записей впереди, кто в очереди, кто у мастеров, кто ждёт оплаты;
 * мастера — свободен / с клиентом / выходной; ближайшие записи, опоздания и записи из Telegram.
 */
export default function SalonToday({
  visits,
  masters,
  now,
  onOpen,
}: {
  visits: Visit[];
  masters: SalonMaster[];
  now: number;
  onOpen: (v?: Visit) => void;
}) {
  const booked = visits.filter((v) => v.status === 'booked' && v.startsAt).sort((a, b) => minsOf(a.startsAt) - minsOf(b.startsAt));
  const ahead = booked.filter((v) => minsOf(v.startsAt) >= now - 15 * 60_000);
  const late = booked.filter((v) => minsOf(v.startsAt) < now);
  const queue = visits.filter((v) => v.status === 'waiting');
  const inService = visits.filter((v) => v.status === 'in_service');
  const toPay = visits.filter((v) => v.status === 'finished');
  const online = booked.filter((v) => v.source === 'telegram');
  const done = visits.filter((v) => v.status === 'done').length;
  const next = booked.slice(0, 6);
  const t = nowHHMM(now);

  const masterState = (m: SalonMaster): { text: string; tone: string } => {
    const cur = inService.find((v) => v.masterId === m.id);
    if (cur) {
      const end = cur.startedAt ? minsOf(cur.startedAt) + Math.max(15, cur.durationMin) * 60_000 : 0;
      return { text: end ? `с клиентом, до ~${hhmm(end)}` : 'с клиентом', tone: 'text-primary' };
    }
    if (!m.hours) return { text: m.hoursNote ? `выходной · ${m.hoursNote}` : 'выходной', tone: 'text-faint' };
    if (t < m.hours.from) return { text: `с ${m.hours.from}`, tone: 'text-muted-foreground' };
    if (t >= m.hours.to) return { text: 'закончил день', tone: 'text-faint' };
    const nextOwn = booked.find((v) => v.masterId === m.id && minsOf(v.startsAt) > now);
    return { text: nextOwn ? `свободен до ${formatTime(nextOwn.startsAt)}` : `свободен до ${m.hours.to}`, tone: 'text-money-in' };
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2 min-[560px]:grid-cols-4">
        <button type="button" className={stat} onClick={() => onOpen()}>
          <span className="text-[12px] text-muted-foreground">Записей впереди</span>
          <b className="text-[20px] tabular-nums">{ahead.length}</b>
          {online.length > 0 && <span className="text-[12px] text-primary">из Telegram: {online.length}</span>}
        </button>
        <button type="button" className={stat} onClick={() => onOpen()}>
          <span className="text-[12px] text-muted-foreground">Живая очередь</span>
          <b className={cn('text-[20px] tabular-nums', queue.length > 0 && 'text-money-debt')}>{queue.length}</b>
          {queue[0]?.queuedAt && <span className="text-[12px] text-muted-foreground">ждёт с {formatTime(queue[0].queuedAt)}</span>}
        </button>
        <button type="button" className={stat} onClick={() => onOpen()}>
          <span className="text-[12px] text-muted-foreground">У мастеров</span>
          <b className="text-[20px] tabular-nums">{inService.length}</b>
          <span className="text-[12px] text-muted-foreground">обслужено: {done}</span>
        </button>
        <button type="button" className={cn(stat, toPay.length > 0 && 'border-money-debt')} onClick={() => onOpen(toPay[0])}>
          <span className="text-[12px] text-muted-foreground">Ждут оплаты</span>
          <b className={cn('text-[20px] tabular-nums', toPay.length > 0 && 'text-money-debt')}>{toPay.length}</b>
        </button>
      </div>

      {late.length > 0 && (
        <button
          type="button"
          className="flex items-center gap-2 rounded-md border border-money-out bg-[var(--out-soft)] px-3 py-2 text-left text-[14px]"
          onClick={() => onOpen(late[0])}
        >
          <Icon name="alert" size={20} className="shrink-0 text-money-out" />
          <span className="min-w-0 flex-1">
            <b>{late.length} {plural(late.length, 'клиент опаздывает', 'клиента опаздывают', 'клиентов опаздывают')}</b>
            <span className="text-muted-foreground"> · {late.map((v) => `${formatTime(v.startsAt)} ${v.customerName ?? 'клиент'}`).slice(0, 2).join(', ')}</span>
          </span>
        </button>
      )}

      {masters.length > 0 && (
        <div className="flex flex-col gap-1">
          <div className="text-[12px] font-bold tracking-[0.06em] text-muted-foreground uppercase">Мастера</div>
          {masters.map((m) => {
            const s = masterState(m);
            return (
              <div key={m.id} className="flex min-h-[36px] items-center justify-between gap-2 border-b border-border py-1 last:border-0">
                <span className="truncate font-semibold">{m.name}</span>
                <span className={cn('shrink-0 text-[13px]', s.tone)}>{s.text}</span>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-1">
        <div className="text-[12px] font-bold tracking-[0.06em] text-muted-foreground uppercase">Ближайшие записи</div>
        {next.length === 0 ? (
          <div className="text-[14px] text-muted-foreground">На сегодня записей больше нет.</div>
        ) : (
          next.map((v) => {
            const isLate = minsOf(v.startsAt) < now;
            return (
              <button key={v.id} type="button" className="flex min-h-[44px] items-center gap-2.5 rounded-md px-1 text-left hover:bg-surface-2" onClick={() => onOpen(v)}>
                <span className={cn('w-12 shrink-0 font-mono font-bold tabular-nums', isLate && 'text-money-out')}>{formatTime(v.startsAt)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{v.customerName ?? 'Клиент'}</span>
                  <span className="block truncate text-[12.5px] text-muted-foreground">
                    {v.items.map((i) => i.name).join(', ') || 'услуги не выбраны'}
                    {v.masterName ? ` · ${v.masterName}` : ''}
                  </span>
                </span>
                {v.source === 'telegram' && <Badge tone="info" icon="send">TG</Badge>}
                {v.clientConfirmed && <Badge tone="success" icon="check">придёт</Badge>}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
