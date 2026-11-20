import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { basename, dirname, join } from 'node:path';
import type { Db } from './db.js';
import { HallError } from './errors.js';

/**
 * Копии базы кассы. Раз в день касса сама сохраняет копию (хранятся последние 14), администратор может сделать
 * копию в любой момент. Восстановление — при перезапуске программы: работающую базу на ходу не подменить,
 * поэтому касса отмечает, какую копию поставить, и при следующем запуске ставит её (а текущую базу перед этим
 * тоже сохраняет). Сессии, смены, бар и пополнения и так уходят на сайт — копия бережёт то, что живёт только
 * здесь: компьютеры зала, цены, гостей, сотрудников, журнал и то, что ещё не успело уйти на сайт.
 */

export interface BackupInfo {
  name: string;
  at: number;
  size: number;
  kind: 'daily' | 'manual' | 'before-restore';
}

const KEEP = 14;
const KEEP_BEFORE_RESTORE = 3;
const NAME_RE = /^tillo-(\d{8})-(\d{6})-(daily|manual|before-restore)\.db$/;

const pad = (n: number) => String(n).padStart(2, '0');
/** 20261120-143005 — по часам клуба */
function stamp(ms: number, tzOffsetMin: number): string {
  const d = new Date(ms + tzOffsetMin * 60_000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

/** Где лежит отметка «при запуске поставить копию» */
const markerOf = (dbPath: string) => `${dbPath}.restore`;

export class Backups {
  constructor(
    private readonly db: Db,
    private readonly dbPath: string,
    readonly dir: string,
    private readonly now: () => number = Date.now,
    private readonly tzOffsetMin = 300,
  ) {}

  /** Копия базы прямо сейчас — целостная, даже пока касса работает */
  make(kind: BackupInfo['kind'] = 'manual'): BackupInfo {
    mkdirSync(this.dir, { recursive: true });
    let name = `tillo-${stamp(this.now(), this.tzOffsetMin)}-${kind}.db`;
    for (let i = 1; existsSync(join(this.dir, name)); i++) name = name.replace(/(-\d+)?\.db$/, `-${i}.db`);
    const tmp = join(this.dir, `${name}.part`);
    rmSync(tmp, { force: true });
    this.db.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
    renameSync(tmp, join(this.dir, name));
    this.prune();
    return this.info(name)!;
  }

  list(): BackupInfo[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .map((n) => this.info(n))
      .filter((b): b is BackupInfo => b !== null)
      .sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
  }

  /** Сегодня (по часам клуба) копии ещё не было — сделать */
  ensureDaily(): BackupInfo | null {
    const today = stamp(this.now(), this.tzOffsetMin).slice(0, 8);
    if (this.list().some((b) => b.kind !== 'before-restore' && b.name.slice(6, 14) === today)) return null;
    return this.make('daily');
  }

  /**
   * Поставить копию при следующем запуске кассы. Копия проверяется сейчас: открывается и проверяется целиком —
   * испорченная копия не заменит рабочую базу.
   */
  requestRestore(name: string): BackupInfo {
    const b = this.info(name);
    if (!b) throw new HallError('NOT_FOUND', 'Такой копии нет');
    const path = join(this.dir, b.name);
    try {
      const check = new DatabaseSync(path, { readOnly: true });
      try {
        const ok = (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
        const hasPcs = check.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pcs'`).get();
        if (ok !== 'ok' || !hasPcs) throw new Error(ok);
      } finally {
        check.close();
      }
    } catch {
      throw new HallError('BAD_BACKUP', 'Копия повреждена — выберите другую');
    }
    writeFileSync(markerOf(this.dbPath), path, 'utf8');
    return b;
  }

  /** Отметка «поставить копию» есть — касса ждёт перезапуска */
  pendingRestore(): string | null {
    const m = markerOf(this.dbPath);
    return existsSync(m) ? basename(readFileSync(m, 'utf8').trim()) : null;
  }

  cancelRestore(): void {
    rmSync(markerOf(this.dbPath), { force: true });
  }

  private info(name: string): BackupInfo | null {
    const m = NAME_RE.exec(name.replace(/-\d+\.db$/, '.db'));
    if (!m) return null;
    const path = join(this.dir, name);
    if (!existsSync(path)) return null;
    const st = statSync(path);
    return { name, at: st.mtimeMs, size: st.size, kind: m[3] as BackupInfo['kind'] };
  }

  private prune(): void {
    const all = this.list();
    const regular = all.filter((b) => b.kind !== 'before-restore').slice(KEEP);
    const before = all.filter((b) => b.kind === 'before-restore').slice(KEEP_BEFORE_RESTORE);
    for (const b of [...regular, ...before]) rmSync(join(this.dir, b.name), { force: true });
  }
}

/**
 * При запуске, до открытия базы: есть отметка — текущая база уходит в копию «перед восстановлением»,
 * на её место ставится выбранная копия. Возвращает имя поставленной копии или null.
 */
export function applyPendingRestore(dbPath: string, backupDir: string, now = Date.now(), tzOffsetMin = 300): string | null {
  const marker = markerOf(dbPath);
  if (!existsSync(marker)) return null;
  const source = readFileSync(marker, 'utf8').trim();
  rmSync(marker, { force: true });
  if (!existsSync(source)) return null;
  mkdirSync(backupDir, { recursive: true });
  if (existsSync(dbPath)) {
    // Текущую базу — целиком, вместе с журналом WAL: открываем и сохраняем целостную копию
    const cur = new DatabaseSync(dbPath);
    try {
      cur.exec(`VACUUM INTO '${join(backupDir, `tillo-${stamp(now, tzOffsetMin)}-before-restore.db`).replaceAll("'", "''")}'`);
    } finally {
      cur.close();
    }
  }
  for (const ext of ['', '-wal', '-shm']) rmSync(`${dbPath}${ext}`, { force: true });
  mkdirSync(dirname(dbPath), { recursive: true });
  copyFileSync(source, dbPath);
  return basename(source);
}
