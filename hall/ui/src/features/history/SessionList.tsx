import { clock, duration, sum } from '../../shared/format';
import type { SessionView } from '../../shared/types';

/** Завершённые сессии списком: компьютер, гость, время, возврат и итог */
export function SessionList({ sessions }: { sessions: SessionView[] }) {
  return (
    <ul className="divide-y divide-border">
      {sessions.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">
              {s.pcName}
              {s.guestName && <span className="ml-2 font-medium text-muted">{s.guestName}</span>}
            </div>
            <div className="text-[12px] text-muted">
              {clock(s.startedAt)}–{s.endedAt ? clock(s.endedAt) : '…'} · {duration(s.playedMinutes)}
              {s.refund > 0 && <span className="text-out"> · возврат {sum(s.refund)}</span>}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="num text-sm font-bold">{sum(s.charge ?? 0)}</div>
            {s.card > 0 && <div className="text-[12px] text-card">{s.cash > 0 ? 'нал + карта' : 'карта'}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}
