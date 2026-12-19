import { useEffect, useState } from 'react';
import type { OnlineConfig } from './payments.types';
import { OFF, loadOnlineConfig } from './payments.config';

export { resetOnlineConfig } from './payments.config';

export function useOnlineConfig(): OnlineConfig {
  const [cfg, setCfg] = useState<OnlineConfig>(OFF);
  useEffect(() => {
    let alive = true;
    void loadOnlineConfig().then((v) => alive && setCfg(v));
    return () => {
      alive = false;
    };
  }, []);
  return cfg;
}
