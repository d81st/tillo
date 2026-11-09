/**
 * Сетка на вылет (олимпийская система). Чистые функции — без базы, их легко проверить.
 * Размер сетки — ближайшая степень двойки; недостающие места — «проход» сильнейшим посевам.
 */

/** Порядок посевов в первом раунде: 1–8, 4–5, 2–7, 3–6 — сильные встречаются только в конце */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

export function bracketSize(teams: number): number {
  let size = 2;
  while (size < teams) size *= 2;
  return size;
}

export function roundsFor(size: number): number {
  return Math.round(Math.log2(size));
}

export interface PlannedMatch {
  round: number;
  slot: number;
  team1: number | null;
  team2: number | null;
}

/** Все матчи сетки; в первом раунде — участники по посеву (ids в порядке посева), дальше — пусто */
export function planBracket(teamIds: number[]): PlannedMatch[] {
  const size = bracketSize(teamIds.length);
  const order = seedOrder(size);
  const out: PlannedMatch[] = [];
  for (let slot = 0; slot < size / 2; slot++) {
    const a = order[slot * 2];
    const b = order[slot * 2 + 1];
    out.push({ round: 1, slot, team1: teamIds[a - 1] ?? null, team2: teamIds[b - 1] ?? null });
  }
  const rounds = roundsFor(size);
  for (let round = 2; round <= rounds; round++) {
    for (let slot = 0; slot < size / 2 ** round; slot++) out.push({ round, slot, team1: null, team2: null });
  }
  return out;
}

/** Куда проходит победитель матча: следующий раунд, место и сторона */
export function nextSlot(round: number, slot: number): { round: number; slot: number; side: 1 | 2 } {
  return { round: round + 1, slot: Math.floor(slot / 2), side: slot % 2 === 0 ? 1 : 2 };
}

/** Перемешать (жеребьёвка) */
export function shuffled<T>(xs: T[], rnd: () => number = Math.random): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Название раунда: финал, полуфинал, 1/4… */
export function roundName(round: number, rounds: number): string {
  const left = rounds - round;
  if (left === 0) return 'Финал';
  if (left === 1) return 'Полуфинал';
  return `1/${2 ** left}`;
}
