import type { OnlineConfig } from './payments.types';
import * as paymentsApi from './payments.api';

/** Включена ли оплата по QR — без разметки, для React (payments.online.ts) и Solid */

export const OFF: OnlineConfig = { on: false, provider: '', title: '', test: false };
let cache: { at: number; p: Promise<OnlineConfig> } | null = null;

/** Включена ли оплата по QR: окна оплаты открываются часто, поэтому ответ живёт минуту */
export function loadOnlineConfig(): Promise<OnlineConfig> {
  if (!cache || Date.now() - cache.at > 60_000) {
    cache = { at: Date.now(), p: paymentsApi.onlineConfig<OnlineConfig>().catch(() => OFF) };
  }
  return cache.p;
}

/** Настройки поменяли — следующее окно оплаты спросит сервер заново */
export function resetOnlineConfig() {
  cache = null;
}
