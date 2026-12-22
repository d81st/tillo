import { createSignal } from 'solid-js';
import { ALERTS, type AlertKind } from './alerts';

/**
 * Звуки кассы. Сигналы собираются из тонов на месте — файлов нет. Настройка хранится на этом компьютере:
 * у планшета администратора звук может быть выключен, а у кассы — включён.
 */

interface Tone {
  /** Частота, Гц */
  hz: number;
  ms: number;
}

/** Отличаются на слух: вызов — высокий двойной, связь — низкий тройной, конец времени — вниз, гость сел — вверх */
const TONES: Record<AlertKind, Tone[]> = {
  call: [{ hz: 880, ms: 180 }, { hz: 1175, ms: 320 }],
  lost: [{ hz: 330, ms: 180 }, { hz: 330, ms: 180 }, { hz: 262, ms: 420 }],
  end: [{ hz: 784, ms: 200 }, { hz: 587, ms: 200 }, { hz: 440, ms: 380 }],
  self: [{ hz: 523, ms: 140 }, { hz: 698, ms: 240 }],
};
const GAP_MS = 60;
const VOLUME = 0.18;

const KEY = 'tillo-hall-sounds';
interface Prefs {
  /** Звук включён вообще — кнопка в шапке */
  on: boolean;
  /** Какие сигналы выключены */
  off: AlertKind[];
}

function load(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '') as Partial<Prefs>;
    return { on: v.on !== false, off: ALERTS.filter((k) => v.off?.includes(k)) };
  } catch {
    return { on: true, off: [] };
  }
}

const [prefs, setPrefs] = createSignal<Prefs>(load());
export const soundPrefs = prefs;

export function saveSoundPrefs(next: Prefs): void {
  setPrefs(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Хранилище закрыто — настройка проживёт до закрытия окна
  }
}

export const soundOn = (kind: AlertKind): boolean => prefs().on && !prefs().off.includes(kind);

let ctx: AudioContext | null = null;
/** Когда доиграет последний сигнал: следующие встают в очередь, а не звучат вместе */
let busyUntil = 0;

/** Сыграть сигнал. Браузер не даёт звука, пока на странице ничего не нажали, — тогда просто тихо */
export async function play(kind: AlertKind): Promise<void> {
  try {
    ctx ??= new AudioContext();
    const audio = ctx;
    const silent = () => audio.state !== 'running';
    if (silent()) {
      // Без нажатия на странице resume() не завершается: копить сигналы и играть их все разом потом не нужно
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 200))]);
      if (silent()) return;
    }
    let at = Math.max(ctx.currentTime, busyUntil);
    for (const tone of TONES[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const end = at + tone.ms / 1000;
      osc.frequency.value = tone.hz;
      // Плавное начало и конец — без щелчков
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(VOLUME, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(end);
      at = end + GAP_MS / 1000;
    }
    busyUntil = at + 0.15;
  } catch {
    // Нет звукового устройства — без звука
  }
}
