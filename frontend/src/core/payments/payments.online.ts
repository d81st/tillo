import { useEffect, useState } from 'react';
import type { OnlineConfig } from './payments.types';
import * as paymentsApi from './payments.api';

const OFF: OnlineConfig = { on: false, provider: '', title: '', test: false };
let cache: { at: number; p: Promise<OnlineConfig> } | null = null;

/** Включена ли оплата по QR: окна оплаты открываются часто, поэтому ответ живёт минуту */
function loadOnlineConfig(): Promise<OnlineConfig> {
  if (!cache || Date.now() - cache.at > 60_000) {
    cache = { at: Date.now(), p: paymentsApi.onlineConfig<OnlineConfig>().catch(() => OFF) };
  }
  return cache.p;
}

/** Настройки поменяли — следующее окно оплаты спросит сервер заново */
export function resetOnlineConfig() {
  cache = null;
}

export function useOnlineConfig(): OnlineConfig {
  const [cfg, setCfg] = useState<OnlineConfig>(OFF);
  useEffect(() => {
    let alive = true;
    loadOnlineConfig().then((v) => alive && setCfg(v));
    return () => {
      alive = false;
    };
  }, []);
  return cfg;
}
