import type { Match, Team, TournamentStatus } from './tournaments.types';

export const STATUS: Record<TournamentStatus, { label: string; tone: 'info' | 'success' | 'neutral' | 'danger' }> = {
  registration: { label: 'идёт запись', tone: 'info' },
  running: { label: 'идут матчи', tone: 'success' },
  finished: { label: 'завершён', tone: 'neutral' },
  cancelled: { label: 'отменён', tone: 'danger' },
};

/** Финал, полуфинал, 1/4… — так же, как на сервере */
export function roundName(round: number, rounds: number): string {
  const left = rounds - round;
  if (left === 0) return 'Финал';
  if (left === 1) return 'Полуфинал';
  return `1/${2 ** left}`;
}

export function formatText(teamSize: number): string {
  return teamSize === 1 ? 'каждый сам за себя' : `команды ${teamSize}×${teamSize}`;
}

export const PLACE_MEDAL: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };

/** Матч можно сыграть: оба соперника известны, это не проход без соперника */
export function playable(m: Match): boolean {
  return !m.bye && m.team1Id !== null && m.team2Id !== null;
}

/** Следующий несыгранный матч — «что сейчас играем» */
export function nextUp(matches: Match[]): Match | null {
  return matches.filter((m) => playable(m) && m.winnerId === null).sort((a, b) => a.round - b.round || a.slot - b.slot)[0] ?? null;
}

export function teamMap(teams: Team[]): Map<number, Team> {
  return new Map(teams.map((t) => [t.id, t]));
}

/** Локальная дата и время из ISO — для полей формы */
export function localParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}
