/**
 * Устройство кассы: планшет или компьютер, подключённый к бизнесу кодом из CRM.
 * Ключ устройства хранится в браузере этого устройства и уходит с каждым запросом (X-Device-Token):
 * сервер привязывает к нему вход сотрудника. Отключили устройство в CRM — ключ перестаёт действовать.
 */
export interface DeviceInfo {
  token: string;
  id: number;
  name: string;
  businessName: string;
}

const KEY = 'tillo.device';

export function getDevice(): DeviceInfo | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v && typeof v.token === 'string' ? (v as DeviceInfo) : null;
  } catch {
    return null;
  }
}

export function setDevice(d: DeviceInfo | null) {
  try {
    if (d) localStorage.setItem(KEY, JSON.stringify(d));
    else localStorage.removeItem(KEY);
  } catch {
    /* хранилище недоступно — устройство не запомнится */
  }
}

/** На весь экран и без засыпания экрана — касса весь день перед глазами */
export async function enterFullscreen(): Promise<void> {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* браузер не разрешил — работаем как есть */
  }
}

export async function exitFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
  } catch {
    /* ничего */
  }
}

type WakeLock = { release: () => Promise<void> };
let lock: WakeLock | null = null;

/** Экран кассы не гаснет, пока открыта вкладка (если браузер это умеет) */
export async function keepAwake(on: boolean): Promise<void> {
  const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLock> } };
  try {
    if (on && !lock && nav.wakeLock && document.visibilityState === 'visible') lock = await nav.wakeLock.request('screen');
    if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch {
    lock = null;
  }
}

/** Вкладка вернулась на экран — замок экрана браузер снимает сам, ставим заново */
export function rearmWakeLock() {
  lock = null;
  void keepAwake(true);
}
