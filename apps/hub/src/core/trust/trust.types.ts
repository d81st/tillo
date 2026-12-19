import type { Db } from '../lib/db.js';
import type { ModuleKey } from '../lib/modules.js';

/** Уровень доверия: с какого числа баллов начинается */
export interface TrustLevel {
  name: string;
  min: number;
}

/** Быстрая поправка администратора: «Привёл друга +20», «Нарушение правил −30» */
export interface TrustPreset {
  label: string;
  points: number;
}

export interface TrustConfig {
  on: boolean;
  /** Порог баллов, с которого открывается «Записать в долг» */
  debtMin: number;
  levels: TrustLevel[];
  presets: TrustPreset[];
  /** Веса условий, которые бизнес поменял; остальным — вес по умолчанию */
  weights: Record<string, number>;
  longSessionMin: number;
  offpeakFrom: number;
  offpeakTo: number;
}

/** Одно условие начисления или штрафа: ключ, подпись, что считаем и сколько баллов за единицу по умолчанию */
export interface TrustRule {
  key: string;
  label: string;
  /** Что считаем: «сессия», «час», «долг» — для подписи «3 сессии × 2» */
  unit: string;
  weight: number;
  hint?: string;
}

/**
 * Часть подсчёта баллов от модуля. Ядро считает условия долгов и бара, отрасли приносят свои (сессии, брони,
 * турниры, абонементы, ПК-зал): в `src/modules.ts` модуль регистрирует свою часть, ядро отраслей не знает.
 * Баллы не хранятся: это сумма «сколько раз сделал × вес» по истории клиента, поэтому они не сгорают, а у тех,
 * у кого история уже есть, баллы есть сразу.
 */
export interface TrustSource {
  /** Модуль-владелец: нет — часть ядра; есть — условия действуют, пока модуль включён */
  module?: ModuleKey;
  rules: TrustRule[];
  /** Сколько раз каждый из клиентов выполнил каждое условие (ключ → число); нет клиента — нулей */
  count(db: Db, customerIds: number[], cfg: TrustConfig): Promise<Map<number, Record<string, number>>>;
}
