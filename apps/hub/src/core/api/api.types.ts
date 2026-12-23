interface ApiKeyView {
  id: number;
  name: string;
  /** Последние знаки ключа — узнать, который из них стоит на сайте */
  tail: string;
  /** От чьего имени работает; отключили сотрудника — ключ не действует */
  user: { id: number; name: string; active: boolean };
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  lastIp: string | null;
  /** За последние 30 дней */
  calls: number;
  errors: number;
}

export interface ApiKeysView {
  enabled: boolean;
  keys: ApiKeyView[];
  /** Сотрудники, которым можно выдать ключ: без управления бизнесом */
  staff: Array<{ id: number; name: string }>;
}
