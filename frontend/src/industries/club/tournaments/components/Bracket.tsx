import { formatDateTime } from '../../../../shared/format';
import { cn } from '@/lib/utils';
import { roundName, teamMap } from '../tournaments.model';
import type { Match, Team } from '../tournaments.types';

function Side({ team, score, win, decided }: { team: Team | undefined; score: number | null; win: boolean; decided: boolean }) {
  return (
    <div className={cn('flex min-h-[34px] items-center gap-2 px-2.5', decided && !win && 'opacity-55')}>
      <span className={cn('min-w-0 flex-1 truncate', win && 'font-semibold')}>{team ? team.name : <span className="text-faint">—</span>}</span>
      <span className={cn('tabular-nums', win ? 'font-bold text-money-in' : 'text-muted-foreground')}>{score ?? ''}</span>
    </div>
  );
}

/**
 * Сетка на вылет: раунды колонками слева направо, на телефоне — горизонтальная прокрутка.
 * Нажатие на матч открывает результат и расписание.
 */
export default function Bracket({ matches, teams, rounds, onOpen, next }: { matches: Match[]; teams: Team[]; rounds: number; onOpen?: (m: Match) => void; next: Match | null }) {
  const byId = teamMap(teams);
  const cols = Array.from({ length: rounds }, (_, i) => matches.filter((m) => m.round === i + 1));
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2" role="region" aria-label="Турнирная сетка" tabIndex={0}>
      <div className="flex min-w-max gap-3">
        {cols.map((col, i) => (
          <div key={i} className="flex w-[230px] flex-col">
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">{roundName(i + 1, rounds)}</div>
            <div className="flex flex-1 flex-col justify-around gap-2.5">
              {col.map((m) => {
                const decided = m.winnerId !== null;
                const ready = !m.bye && m.team1Id !== null && m.team2Id !== null;
                const isNext = next?.id === m.id;
                const body = (
                  <>
                    <Side team={m.team1Id ? byId.get(m.team1Id) : undefined} score={m.score1} win={decided && m.winnerId === m.team1Id} decided={decided} />
                    <div className="h-px bg-border" />
                    {m.bye ? (
                      <div className="flex min-h-[34px] items-center px-2.5 text-[13px] text-muted-foreground">проход без соперника</div>
                    ) : (
                      <Side team={m.team2Id ? byId.get(m.team2Id) : undefined} score={m.score2} win={decided && m.winnerId === m.team2Id} decided={decided} />
                    )}
                    {(m.scheduledAt || m.stations.length > 0 || m.mvp) && (
                      <div className="border-t border-border px-2.5 py-1 text-[12px] text-muted-foreground">
                        {[m.scheduledAt ? formatDateTime(m.scheduledAt) : '', m.stations.join(', '), m.mvp ? `MVP: ${m.mvp}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </>
                );
                const cls = cn('overflow-hidden rounded-md border bg-surface text-left text-[14px]', isNext ? 'border-primary ring-1 ring-primary' : 'border-border', m.bye && 'opacity-70');
                return onOpen && !m.bye && (ready || decided) ? (
                  <button key={m.id} type="button" className={cn(cls, 'active:bg-surface-2')} onClick={() => onOpen(m)} aria-label={`${roundName(m.round, rounds)}: ${byId.get(m.team1Id ?? 0)?.name ?? '—'} против ${byId.get(m.team2Id ?? 0)?.name ?? '—'}`}>
                    {body}
                  </button>
                ) : (
                  <div key={m.id} className={cls}>
                    {body}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
