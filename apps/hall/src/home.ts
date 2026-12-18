import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { format } from 'node:util';

/**
 * Где касса держит базу, копии и журнал.
 *
 * Установленная касса (Tillo-Kassa-Setup.exe) запускается планировщиком Windows от имени системы, без окна:
 *   node kassa.mjs --watch --home C:\ProgramData\Tillo\Kassa
 * В папке --home: hall.db, backups\ (или папка из kassa.json — её выбирают при установке, лучше второй диск)
 * и kassa.log — окна нет, поэтому всё, что касса пишет, идёт в журнал.
 * Без --home — как раньше: HALL_DB, HALL_BACKUP_DIR или hall.db в текущей папке.
 */
export interface HallHome {
  dbPath: string;
  backupDir: string;
  /** Журнал вместо окна консоли — только у установленной кассы */
  logFile: string | null;
}

/** Журнал больше 5 МБ — начинается заново, прежний остаётся рядом (.old) */
export const LOG_LIMIT = 5_000_000;

export function argValue(argv: string[], name: string): string | null {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
}

export function resolveHome(argv: string[], env: NodeJS.ProcessEnv): HallHome {
  const home = argValue(argv, '--home');
  if (!home) {
    const dbPath = resolve(env.HALL_DB ?? 'hall.db');
    return { dbPath, backupDir: resolve(env.HALL_BACKUP_DIR ?? join(dirname(dbPath), 'backups')), logFile: null };
  }
  const dir = resolve(home);
  let configured: string | null = null;
  try {
    const cfg = JSON.parse(readFileSync(join(dir, 'kassa.json'), 'utf8')) as { backupDir?: unknown };
    if (typeof cfg.backupDir === 'string' && cfg.backupDir.trim()) configured = cfg.backupDir.trim();
  } catch {
    // Файла нет или он испорчен — копии в папке кассы
  }
  return {
    dbPath: resolve(env.HALL_DB ?? join(dir, 'hall.db')),
    backupDir: resolve(env.HALL_BACKUP_DIR ?? configured ?? join(dir, 'backups')),
    logFile: join(dir, 'kassa.log'),
  };
}

/** Всё, что касса пишет (console.log / console.error), — ещё и в журнал. Журнал не должен ронять кассу */
export function attachLog(file: string, now: () => Date = () => new Date()): void {
  mkdirSync(dirname(file), { recursive: true });
  try {
    if (existsSync(file) && statSync(file).size > LOG_LIMIT) renameSync(file, `${file}.old`);
  } catch {
    // Журнал занят другим процессом кассы (сторож и касса пишут в один файл) — продолжим в него же
  }
  const write = (level: string, args: unknown[]) => {
    try {
      appendFileSync(file, `${now().toISOString()} ${level}${format(...args)}\n`);
    } catch {
      // Диск полон или файл занят — касса работает дальше
    }
  };
  const log = console.log.bind(console);
  const error = console.error.bind(console);
  console.log = (...args: unknown[]) => {
    write('', args);
    log(...args);
  };
  console.error = (...args: unknown[]) => {
    write('ОШИБКА ', args);
    error(...args);
  };
}
