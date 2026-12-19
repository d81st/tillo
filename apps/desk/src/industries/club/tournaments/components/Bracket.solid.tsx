/** @jsxImportSource solid-js */
import { createMemo, For, Show, type JSX } from 'solid-js';
import { formatDateTime } from '../../../../shared/format';
import { cn } from '@/lib/utils';
import { roundName, teamMap } from '../tournaments.model';
import type { Match, Team } from '../tournaments.types';

function Side(props: { team: Team | undefined; score: number | null; win: boolean; decided: boolean }) {
  return (
    <div class={cn('flex min-h-[34px] items-center gap-2 px-2.5', props.decided && !props.win && 'opacity-55')}>
      <span class={cn('min-w-0 flex-1 truncate', props.win && 'font-semibold')}>
        <Show when={props.team} fallback={<span class="text-faint">—</span>}>
          {props.team!.name}
        </Show>
      </span>
      <span class={cn('tabular-nums', props.win ? 'font-bold text-money-in' : 'text-muted-foreground')}>{props.score ?? ''}</span>
    </div>
  );
}

/**
 * Сетка на вылет (как Bracket.tsx): раунды колонками слева направо, на телефоне — горизонтальная прокрутка.
 * Нажатие на матч открывает результат и расписание. Матчи — те же объекты хранилища: счёт с другого устройства
 * меняет только свою клетку.
 */
export default function Bracket(props: { matches: Match[]; teams: Team[]; rounds: number; onOpen?: (m: Match) => void; next: Match | null }) {
  const byId = createMemo(() => teamMap(props.teams));
  const cols = createMemo(() => Array.from({ length: props.rounds }, (_, i) => props.matches.filter((m) => m.round === i + 1)));
  return (
    <div class="-mx-4 overflow-x-auto px-4 pb-2" role="region" aria-label="Турнирная сетка" tabIndex={0}>
      <div class="flex min-w-max gap-3">
        <For each={cols()}>
          {(col, i) => (
            <div class="flex w-[230px] flex-col">
              <div class="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">{roundName(i() + 1, props.rounds)}</div>
              <div class="flex flex-1 flex-col justify-around gap-2.5">
                <For each={col}>
                  {(m) => {
                    const decided = () => m.winnerId !== null;
                    const ready = () => !m.bye && m.team1Id !== null && m.team2Id !== null;
                    const isNext = () => props.next?.id === m.id;
                    const body = (): JSX.Element => (
                      <>
                        <Side team={m.team1Id ? byId().get(m.team1Id) : undefined} score={m.score1} win={decided() && m.winnerId === m.team1Id} decided={decided()} />
                        <div class="h-px bg-border" />
                        <Show
                          when={!m.bye}
                          fallback={<div class="flex min-h-[34px] items-center px-2.5 text-[13px] text-muted-foreground">проход без соперника</div>}
                        >
                          <Side team={m.team2Id ? byId().get(m.team2Id) : undefined} score={m.score2} win={decided() && m.winnerId === m.team2Id} decided={decided()} />
                        </Show>
                        <Show when={m.scheduledAt || m.stations.length > 0 || m.mvp}>
                          <div class="border-t border-border px-2.5 py-1 text-[12px] text-muted-foreground">
                            {[m.scheduledAt ? formatDateTime(m.scheduledAt) : '', m.stations.join(', '), m.mvp ? `MVP: ${m.mvp}` : ''].filter(Boolean).join(' · ')}
                          </div>
                        </Show>
                      </>
                    );
                    const cls = () => cn('overflow-hidden rounded-md border bg-surface text-left text-[14px]', isNext() ? 'border-primary ring-1 ring-primary' : 'border-border', m.bye && 'opacity-70');
                    return (
                      <Show when={props.onOpen && !m.bye && (ready() || decided())} fallback={<div class={cls()}>{body()}</div>}>
                        <button
                          type="button"
                          class={cn(cls(), 'active:bg-surface-2')}
                          onClick={() => props.onOpen!(m)}
                          aria-label={`${roundName(m.round, props.rounds)}: ${byId().get(m.team1Id ?? 0)?.name ?? '—'} против ${byId().get(m.team2Id ?? 0)?.name ?? '—'}`}
                        >
                          {body()}
                        </button>
                      </Show>
                    );
                  }}
                </For>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
