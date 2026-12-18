import { spawn } from 'node:child_process';
import { runsAsSingleFile } from './sea.js';

/**
 * Сторож кассы. Сервер зала — отдельный процесс: упал, его закрыли или он сам вышел,
 * чтобы поставить копию базы — сторож поднимает его снова. Окно браузера к этому не относится:
 * закрыли вкладку — сервер жив, экран открывается по тому же адресу.
 * Остановили самого сторожа (выключение компьютера, Ctrl+C) — кассу за ним не поднимаем.
 * Пять мгновенных падений подряд — стоп, иначе битый запуск крутился бы без конца.
 */

export const RESTART_PAUSE_MS = 2_000;
/** Дольше этого — запуск считается удачным, счётчик падений сбрасывается */
export const STABLE_MS = 5_000;
export const FAST_LIMIT = 5;

export function planRestart(ranMs: number, fastCrashes: number): { again: boolean; pauseMs: number; fastCrashes: number } {
  if (ranMs >= STABLE_MS) return { again: true, pauseMs: RESTART_PAUSE_MS, fastCrashes: 0 };
  const n = fastCrashes + 1;
  if (n >= FAST_LIMIT) return { again: false, pauseMs: 0, fastCrashes: n };
  return { again: true, pauseMs: RESTART_PAUSE_MS * n, fastCrashes: n };
}

/** Аргументы дочерней кассы: те же, что у сторожа, но без --watch, чтобы она не сторожила сама себя */
export function childArgv(argv: string[], execArgv: string[]): string[] {
  return [...execArgv, ...argv.slice(1).filter((a) => a !== '--watch')];
}

export async function runWatch(opts: {
  start: () => { exited: Promise<number | null>; kill: () => void };
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
  now?: () => number;
  isStopping: () => boolean;
}): Promise<'stopped' | 'gave-up'> {
  const now = opts.now ?? Date.now;
  let fast = 0;
  while (!opts.isStopping()) {
    const started = now();
    const child = opts.start();
    const code = await child.exited;
    if (opts.isStopping()) return 'stopped';
    const plan = planRestart(now() - started, fast);
    fast = plan.fastCrashes;
    if (!plan.again) {
      opts.log(`Касса падает сразу ${fast} раз подряд — сторож остановился. Причина в журнале выше.`);
      return 'gave-up';
    }
    opts.log(`Касса остановилась (код ${code ?? 'нет'}). Снова через ${plan.pauseMs / 1000} с.`);
    await opts.sleep(plan.pauseMs);
  }
  return 'stopped';
}

/** Запустить сторожа этим же процессом node: касса — его дочерний процесс */
export function startWatchProcess(): Promise<'stopped' | 'gave-up'> {
  let stopping = false;
  let killChild: (() => void) | null = null;
  const stop = () => {
    stopping = true;
    killChild?.();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  // В одном файле (SEA) вторым в argv снова идёт сам файл — в аргументы кассы он не нужен
  const args = childArgv(runsAsSingleFile() ? process.argv.slice(1) : process.argv, process.execArgv);
  return runWatch({
    isStopping: () => stopping,
    log: (line) => console.log(`[сторож] ${line}`),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    start: () => {
      const child = spawn(process.execPath, args, { stdio: 'inherit', env: process.env });
      const kill = () => child.kill('SIGTERM');
      killChild = kill;
      return {
        kill,
        exited: new Promise((resolve) => {
          child.on('exit', (code) => resolve(code));
          child.on('error', () => resolve(1));
        }),
      };
    },
  });
}
