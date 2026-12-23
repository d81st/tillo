import { createPublicKey, verify } from 'node:crypto';
import type { Db } from './db.js';
import { HallError } from './errors.js';

/**
 * Лицензия кассы: подписанная сервером запись «бизнес, сколько компьютеров, до какого числа». Подпись проверяется открытым ключом,
 * зашитым в кассу (keys.ts), — подделать лицензию, не зная закрытого ключа сервера, нельзя. Сервер продлевает лицензию на неделю
 * при каждом обмене, пока подписка бизнеса действует. Касса без интернета работает по последней лицензии до конца срока; потом новые сессии
 * не продаются, но идущие не прерываются никогда. Пока ключ проверки не зашит или лицензии ещё не было — касса работает как раньше.
 */

const DAY = 86_400_000;
/** За сколько дней до конца срока касса начинает предупреждать */
const WARN_DAYS = 2;

export interface LicensePayload {
  v: number;
  businessId: number;
  app: number;
  pcs: number;
  issuedAt: string;
  until: string;
  state: string;
}

export type LicenseState = 'off' | 'none' | 'ok' | 'warn' | 'expired';

export interface LicenseStatus {
  state: LicenseState;
  /** Сколько компьютеров разрешено; null — лицензии нет */
  pcs: number | null;
  /** До какого числа действует (мс); null — лицензии нет */
  until: number | null;
  /** Состояние подписки бизнеса на сайте на момент выдачи */
  plan: string | null;
  message: string;
}

interface Stored {
  payload: string;
  signature: string;
  fetchedAt: number;
  /** Самое позднее время, которое касса видела: перевод часов назад срок не продлевает */
  maxSeen: number;
}

export const signedText = (payload: string) => `tillo-license|${payload}`;

/** Подпись верна? Любая ошибка разбора — «нет» */
export function verifyLicense(publicKeyPem: string, payload: string, signature: string): boolean {
  try {
    return verify('sha256', Buffer.from(signedText(payload)), { key: createPublicKey(publicKeyPem), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

export class License {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly publicKey: string,
  ) {}

  private load(): Stored | null {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'license'`)?.value;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Stored;
    } catch {
      return null;
    }
  }

  private save(s: Stored): void {
    this.db.run(`INSERT INTO settings (key, value) VALUES ('license', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(s));
  }

  /** Проверка включена: ключ зашит в кассу */
  get enabled(): boolean {
    return this.publicKey.trim().length > 0;
  }

  private current(): { stored: Stored; p: LicensePayload } | null {
    const stored = this.load();
    if (!stored || !this.enabled || !verifyLicense(this.publicKey, stored.payload, stored.signature)) return null;
    try {
      return { stored, p: JSON.parse(stored.payload) as LicensePayload };
    } catch {
      return null;
    }
  }

  /**
   * Принять лицензию с сайта. Подпись неверна, лицензия чужого приложения или старее принятой (повтор старой записи, чтобы вернуть срок) — отказ.
   * appId — номер приложения, под которым касса подключена к сайту (если известен).
   */
  apply(payload: string, signature: string, appId?: number | null): LicenseStatus {
    if (!this.enabled) return this.status();
    if (!verifyLicense(this.publicKey, payload, signature)) throw new HallError('LICENSE_BAD', 'Подпись лицензии не сошлась — лицензия не принята');
    let p: LicensePayload;
    try {
      p = JSON.parse(payload) as LicensePayload;
    } catch {
      throw new HallError('LICENSE_BAD', 'Лицензию не разобрать');
    }
    if (p.v !== 1 || !Number.isFinite(Date.parse(p.until)) || !Number.isFinite(Date.parse(p.issuedAt)) || !Number.isInteger(p.pcs) || p.pcs < 1) throw new HallError('LICENSE_BAD', 'Лицензия заполнена неверно');
    if (appId && p.app !== appId) throw new HallError('LICENSE_BAD', 'Лицензия выдана другому приложению');
    const old = this.current();
    // Сравниваем только со своей прежней: кассу могли подключить к другому бизнесу
    if (old && old.p.app === p.app && Date.parse(p.issuedAt) < Date.parse(old.p.issuedAt)) throw new HallError('LICENSE_OLD', 'Это более старая лицензия, чем уже принятая');
    const now = this.now();
    // Время выдачи подписано сайтом — ему верим больше, чем часам кассы: они могли однажды уйти на годы вперёд, и касса
    // считала бы срок вышедшим навсегда. Повтор той же лицензии «виденное» время не отматывает
    const fresh = !old || old.p.app !== p.app || Date.parse(p.issuedAt) > Date.parse(old.p.issuedAt);
    this.save({ payload, signature, fetchedAt: now, maxSeen: fresh ? Date.parse(p.issuedAt) : Math.max(now, old.stored.maxSeen) });
    return this.status();
  }

  /** Забыть лицензию: сайт, к которому подключена касса, их не выдаёт */
  clear(): void {
    this.db.run(`DELETE FROM settings WHERE key = 'license'`);
  }

  /** Запомнить текущее время как «самое позднее виденное» — раз в минуту; без лицензии ничего не делает */
  touch(): void {
    const s = this.load();
    const now = this.now();
    if (s && now > s.maxSeen + 60_000) this.save({ ...s, maxSeen: now });
  }

  status(): LicenseStatus {
    if (!this.enabled) return { state: 'off', pcs: null, until: null, plan: null, message: 'Проверка лицензии не включена: касса работает без ограничений.' };
    const cur = this.current();
    if (!cur) {
      const had = this.load();
      return {
        state: 'none',
        pcs: null,
        until: null,
        plan: null,
        message: had ? 'Сохранённая лицензия не прошла проверку подписи — получите новую: подключите кассу к сайту.' : 'Лицензия ещё не получена — касса получит её при обмене с сайтом.',
      };
    }
    // Время, которое видела касса: перевод часов назад срок не продлевает
    const eff = Math.max(this.now(), cur.stored.maxSeen);
    const until = Date.parse(cur.p.until);
    const left = Math.ceil((until - eff) / DAY);
    const base = { pcs: cur.p.pcs, until, plan: cur.p.state };
    // Кассу отключили от сайта: продлевать лицензию некому, но неделю она ещё работает — успеть подключить обратно
    const alone = !this.db.get(`SELECT 1 FROM settings WHERE key = 'cloud.key'`);
    if (eff > until) {
      return {
        state: 'expired',
        ...base,
        message:
          cur.p.state === 'expired'
            ? 'Подписка бизнеса на сайте закончилась: новые сессии не продаются. Продлите подписку — идущие сессии не прерываются.'
            : alone
              ? 'Касса отключена от сайта больше недели: новые сессии не продаются. Подключите её — и продажа сразу включится. Идущие сессии не прерываются.'
              : 'Лицензия не продлевалась больше недели (нет связи с сайтом): новые сессии не продаются. Проверьте интернет — идущие сессии не прерываются.',
      };
    }
    if (alone) return { state: 'warn', ...base, message: `Касса отключена от сайта: новые сессии продаются ещё ${left} дн. Подключите её обратно — всё продолжится без перерыва.` };
    if (until - eff <= WARN_DAYS * DAY) return { state: 'warn', ...base, message: `Лицензия не продлевается: осталось ${left} дн. Проверьте связь с сайтом, иначе новые сессии перестанут продаваться.` };
    return { state: 'ok', ...base, message: `Лицензия действует${cur.p.state === 'free' ? '' : ` (подписка: ${cur.p.state})`}, компьютеров по лицензии: ${cur.p.pcs}.` };
  }

  /** Новые сессии продавать нельзя: лицензия закончилась (идущие не прерываются) */
  assertCanSell(): void {
    const st = this.status();
    if (st.state === 'expired') throw new HallError('LICENSE_EXPIRED', st.message);
  }

  /** Нельзя подключить больше компьютеров, чем в лицензии; count — сколько станет после добавления */
  assertPcCount(count: number): void {
    const st = this.status();
    if ((st.state === 'ok' || st.state === 'warn') && st.pcs !== null && count > st.pcs) {
      throw new HallError('LICENSE_PCS', `По лицензии можно подключить компьютеров: ${st.pcs}. Больше — после расширения лицензии.`);
    }
  }
}
