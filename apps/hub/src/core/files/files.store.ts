import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';

/**
 * Объектный склад файлов. В базе лежат только описание и ключ; сами байты — в приватном бакете Supabase Storage
 * (прод) или в папке (разработка и проверки). Ключ строит сервер: `b<бизнес>/<вид>/<номер дела>/<uuid>.<расширение>` —
 * без имён от пользователя, поэтому из него нельзя «выйти» из папки.
 */
export interface FileStore {
  put(key: string, bytes: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
}

const SAFE_KEY = /^b\d+\/[a-z][a-z0-9_]{1,31}\/\d+\/[0-9a-f-]{36}\.[a-z]{3,4}$/;
function checkKey(key: string): void {
  if (!SAFE_KEY.test(key)) throw new Error(`Недопустимый ключ файла: ${key}`);
}

export const filesEnabled = () => config.filesDriver !== 'off';

class LocalStore implements FileStore {
  private root = config.filesDir || path.join(os.tmpdir(), 'tillo-files');
  async put(key: string, bytes: Buffer): Promise<void> {
    checkKey(key);
    const file = path.join(this.root, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes, { flag: 'wx' });
  }
  async get(key: string): Promise<Buffer> {
    checkKey(key);
    return fs.readFile(path.join(this.root, key));
  }
}

class SupabaseStore implements FileStore {
  private url(key: string) {
    return `${config.supabaseUrl}/storage/v1/object/${encodeURIComponent(config.filesBucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }
  private headers(extra: Record<string, string> = {}) {
    // Новый секретный ключ (sb_secret_…) — не JWT: его кладут только в apikey. Старый service_role — JWT, идёт и в Authorization.
    const key = config.supabaseServiceKey;
    return key.startsWith('sb_') ? { apikey: key, ...extra } : { Authorization: `Bearer ${key}`, apikey: key, ...extra };
  }
  async put(key: string, bytes: Buffer, mime: string): Promise<void> {
    checkKey(key);
    const res = await fetch(this.url(key), { method: 'POST', headers: this.headers({ 'Content-Type': mime, 'x-upsert': 'false' }), body: new Uint8Array(bytes) });
    if (!res.ok) throw new Error(`Хранилище файлов: запись не удалась (${res.status})`);
  }
  async get(key: string): Promise<Buffer> {
    checkKey(key);
    const res = await fetch(this.url(key), { headers: this.headers() });
    if (!res.ok) throw new Error(`Хранилище файлов: чтение не удалось (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
}

let store: FileStore | null = null;
/** Склад по настройкам сервера; выключен — понятная ошибка, а не потерянный файл */
export function getStore(): FileStore {
  if (config.filesDriver === 'off') {
    throw new HttpError(503, 'Хранилище файлов не подключено. Обратитесь к администратору системы', 'FILES_OFF');
  }
  store ??= config.filesDriver === 'supabase' ? new SupabaseStore() : new LocalStore();
  return store;
}

/** Только для проверок: подменить склад */
export function setStoreForTests(s: FileStore | null): void {
  store = s;
}
export { SupabaseStore as SupabaseStoreForTests };
