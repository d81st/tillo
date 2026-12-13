import { beep } from './beep';

/** Сигнал «время вышло»: звук, вибрация и уведомление — один раз на сессию (общий для React и Solid) */

/** О какой сессии уже предупредили — помним и после перезагрузки, чтобы сигнал не повторялся при каждом открытии */
const ALERTED_KEY = 'tillo:time-up-alerted';
const alerted = new Set<number>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(ALERTED_KEY) ?? '[]') as number[];
    } catch {
      return [];
    }
  })(),
);

export function signalTimeUp(sessionId: number, stationName: string, notify: (text: string) => void): void {
  if (alerted.has(sessionId)) return;
  alerted.add(sessionId);
  try {
    localStorage.setItem(ALERTED_KEY, JSON.stringify([...alerted].slice(-200)));
  } catch {
    /* хранилище недоступно — помним до перезагрузки */
  }
  beep();
  navigator.vibrate?.([250, 120, 250, 120, 250]);
  notify(`Время вышло: ${stationName}`);
}
