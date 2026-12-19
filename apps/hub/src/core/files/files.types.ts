import type { Db } from '../lib/db.js';
import type { ModuleKey } from '../lib/modules.js';
import type { AuthUser } from '../../middleware/auth.js';

export type FileKind = 'image' | 'pdf';

/** Что файл по содержимому (а не по тому, что назвал браузер) */
export const FILE_TYPES: Record<string, { kind: FileKind; ext: string }> = {
  'image/jpeg': { kind: 'image', ext: 'jpg' },
  'image/png': { kind: 'image', ext: 'png' },
  'image/webp': { kind: 'image', ext: 'webp' },
  'application/pdf': { kind: 'pdf', ext: 'pdf' },
};

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MIN_FILE_BYTES = 100;

export interface FileView {
  id: number;
  name: string;
  mime: string;
  kind: FileKind;
  size: number;
  caption: string;
  position: number;
  createdAt: string;
  createdBy: string | null;
}

/**
 * Кто владеет вложениями одного вида («дело автоэкспертизы», «визит салона»): ядро файлов отраслей не знает, а отрасль
 * в `src/modules.ts` объявляет, к чему можно прикладывать файлы и кому это можно. Чужое дело — как будто его нет (404).
 */
export interface FileOwner {
  /** Значение files.ref_type: `[a-z][a-z0-9_]{1,31}` */
  refType: string;
  /** Модуль, без которого вложений нет (выключили — файлы закрыты) */
  module?: ModuleKey;
  /** Бросает HttpError, если у пользователя нет доступа к делу refId: 404 — нет такого или чужое, 403 — нельзя это делать */
  access(db: Db, user: AuthUser, refId: number, mode: 'read' | 'write'): Promise<void>;
  /** Сколько файлов можно приложить к одному делу (по умолчанию 100) */
  maxFiles?: number;
  /** Какие файлы допустимы (по умолчанию — фото и PDF) */
  kinds?: readonly FileKind[];
  /** Вызывается после любого изменения файлов дела (приложили, подпись, порядок, удалили): отрасль отмечает дело изменённым */
  touch?(db: Db, refId: number): Promise<void>;
}
