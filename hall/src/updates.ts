import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Выпуски программы ПК: папка `updates` рядом с базой кассы. В неё кладут два файла от сборки: `TilloPc-<версия>.exe` и
 * `TilloPc-<версия>.release.json` (версия, размер, SHA-256 и подпись выпуска). Подпись ставит сборка закрытым ключом, который
 * в клубе не лежит; касса проверяет её открытым ключом (keys.ts) и раздаёт компьютерам только проверенное. Компьютер проверяет
 * подпись ещё раз сам. Подменить выпуск в сети клуба или на флешке нельзя: без закрытого ключа подпись не сделать.
 */

export interface ReleaseManifest {
  product: 'pc';
  version: string;
  file: string;
  size: number;
  sha256: string;
  notes?: string;
  signature: string;
}

export interface ReleaseView {
  version: string;
  size: number;
  sha256: string;
  notes: string;
  signature: string;
  /** Подпись верна, файл на месте, размер и SHA-256 совпали — можно раздавать */
  ok: boolean;
  /** Почему нельзя раздавать */
  problem: string;
  path: string;
}

/** Строка для подписи выпуска: версия, хеш и размер файла — любое изменение файла или версии ломает подпись */
export const releaseText = (m: Pick<ReleaseManifest, 'version' | 'sha256' | 'size'>) => `tillo-release|pc|${m.version}|${m.sha256}|${m.size}`;

export function verifyRelease(publicKeyPem: string, m: Pick<ReleaseManifest, 'version' | 'sha256' | 'size' | 'signature'>): boolean {
  try {
    return verify('sha256', Buffer.from(releaseText(m)), { key: createPublicKey(publicKeyPem), dsaEncoding: 'ieee-p1363' }, Buffer.from(m.signature, 'base64'));
  } catch {
    return false;
  }
}

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(\.\d{1,4})?$/;

/** Версии «1.10.0» и «1.9.0» сравниваются по числам, а не по буквам */
export const compareVersions = (a: string, b: string): number => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
};

export class Updates {
  private readonly hashes = new Map<string, { mtime: number; size: number; sha: string }>();

  constructor(
    readonly dir: string,
    private readonly publicKey: string,
  ) {
    mkdirSync(dir, { recursive: true });
  }

  /** Проверка выпусков включена: ключ зашит в кассу */
  get enabled(): boolean {
    return this.publicKey.trim().length > 0;
  }

  private sha256(path: string): string {
    const st = statSync(path);
    const cached = this.hashes.get(path);
    if (cached && cached.mtime === st.mtimeMs && cached.size === st.size) return cached.sha;
    const sha = createHash('sha256').update(readFileSync(path)).digest('hex');
    this.hashes.set(path, { mtime: st.mtimeMs, size: st.size, sha });
    return sha;
  }

  /** Все выпуски из папки, новые сверху; у каждого — можно ли раздавать и если нет, то почему */
  list(): ReleaseView[] {
    const out: ReleaseView[] = [];
    for (const name of readdirSync(this.dir).filter((n) => n.endsWith('.release.json'))) {
      let m: ReleaseManifest;
      try {
        m = JSON.parse(readFileSync(join(this.dir, name), 'utf8')) as ReleaseManifest;
      } catch {
        out.push({ version: name, size: 0, sha256: '', notes: '', signature: '', ok: false, problem: 'Файл описания выпуска не читается', path: '' });
        continue;
      }
      const view: ReleaseView = { version: String(m.version ?? name), size: Number(m.size) || 0, sha256: String(m.sha256 ?? ''), notes: String(m.notes ?? '').slice(0, 500), signature: String(m.signature ?? ''), ok: false, problem: '', path: '' };
      out.push(view);
      if (!this.enabled) {
        view.problem = 'Проверка подписи выпусков не настроена в этой кассе — раздавать нельзя';
        continue;
      }
      if (m.product !== 'pc' || !VERSION_RE.test(view.version) || !/^[0-9a-f]{64}$/.test(view.sha256) || !Number.isInteger(m.size) || m.size < 1 || typeof m.file !== 'string' || m.file.includes('/') || m.file.includes('\\') || !m.file.endsWith('.exe')) {
        view.problem = 'Описание выпуска заполнено неверно';
        continue;
      }
      if (!verifyRelease(this.publicKey, { version: view.version, sha256: view.sha256, size: m.size, signature: view.signature })) {
        view.problem = 'Подпись выпуска не сошлась — выпуск не наш или повреждён';
        continue;
      }
      const path = join(this.dir, m.file);
      if (!existsSync(path)) {
        view.problem = `Нет файла ${m.file} рядом с описанием`;
        continue;
      }
      if (statSync(path).size !== m.size || this.sha256(path) !== view.sha256) {
        view.problem = 'Файл программы не совпал с описанием (размер или контрольная сумма) — скопируйте выпуск заново';
        continue;
      }
      view.ok = true;
      view.path = path;
    }
    return out.sort((a, b) => compareVersions(b.version, a.version));
  }

  /** Выпуск, который можно раздавать; нет или не проверен — null */
  get(version: string): ReleaseView | null {
    return this.list().find((r) => r.version === version && r.ok) ?? null;
  }

  stream(path: string) {
    return createReadStream(path);
  }
}
