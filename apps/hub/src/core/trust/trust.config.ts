import type { Db } from '../lib/db.js';
import type { TrustConfig, TrustLevel, TrustPreset } from './trust.types.js';

export const DEFAULT_LEVELS: TrustLevel[] = [
  { name: 'Новичок', min: 0 },
  { name: 'Постоянный', min: 50 },
  { name: 'Проверенный', min: 150 },
  { name: 'VIP', min: 400 },
];

export const DEFAULT_PRESETS: TrustPreset[] = [
  { label: 'Привёл друга', points: 20 },
  { label: 'Оставил отзыв', points: 10 },
  { label: 'Нарушил правила клуба', points: -30 },
  { label: 'Испортил оборудование', points: -50 },
];

export const DEFAULT_TRUST: TrustConfig = {
  on: false,
  debtMin: 100,
  levels: DEFAULT_LEVELS,
  presets: DEFAULT_PRESETS,
  weights: {},
  longSessionMin: 180,
  offpeakFrom: 6,
  offpeakTo: 16,
};

export async function getTrustConfig(db: Db): Promise<TrustConfig> {
  const { rows } = await db.query(
    `SELECT on_, debt_min, levels, presets, weights, long_session_min, offpeak_from, offpeak_to
     FROM trust_config WHERE business_id = app_business_id()`,
  );
  const r = rows[0];
  if (!r) return DEFAULT_TRUST;
  const levels = Array.isArray(r.levels) && r.levels.length ? (r.levels as TrustLevel[]) : DEFAULT_LEVELS;
  return {
    on: !!r.on_,
    debtMin: Number(r.debt_min),
    levels: [...levels].sort((a, b) => a.min - b.min),
    presets: Array.isArray(r.presets) ? (r.presets as TrustPreset[]) : DEFAULT_PRESETS,
    weights: (r.weights ?? {}) as Record<string, number>,
    longSessionMin: Number(r.long_session_min),
    offpeakFrom: Number(r.offpeak_from),
    offpeakTo: Number(r.offpeak_to),
  };
}

/** Уровень по числу баллов и сколько осталось до следующего */
export function levelOf(cfg: TrustConfig, points: number): { level: TrustLevel; index: number; next: TrustLevel | null; toNext: number | null } {
  let index = 0;
  cfg.levels.forEach((l, i) => {
    if (points >= l.min) index = i;
  });
  const next = cfg.levels[index + 1] ?? null;
  return { level: cfg.levels[index], index, next, toNext: next ? next.min - points : null };
}
