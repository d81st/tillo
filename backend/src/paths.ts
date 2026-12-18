import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Папки сервера на диске — одинаково при запуске из исходников (tsx, тесты) и из собранного одним файлом
 * dist/server.mjs. Ищем вверх от этого файла папку с package.json сервера: в исходниках это src/.. , в сборке dist/.. .
 * Миграции, бланки .docx и модули читаются прямо из исходников (на сервере лежит весь репозиторий), копировать их
 * в dist не нужно.
 */
function findServerDir(from: string): string {
  for (let d = from; ; d = dirname(d)) {
    const pkg = join(d, 'package.json');
    if (existsSync(pkg) && (JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string }).name === 'tillo-backend') return d;
    if (dirname(d) === d) throw new Error(`Не найдена папка сервера (package.json tillo-backend) выше ${from}`);
  }
}

/** backend/ */
export const SERVER_DIR = findServerDir(dirname(fileURLToPath(import.meta.url)));
/** backend/src — исходники сервера: миграции ядра, папки отраслей с миграциями и бланками */
export const SERVER_SRC = join(SERVER_DIR, 'src');
/** Корень репозитория */
export const REPO_DIR = dirname(SERVER_DIR);
/** modules/ — отрасли в одной папке: экран, серверные функции, схемы, миграции (docs/FULLSTACK_PLAN.md) */
export const MODULES_DIR = join(REPO_DIR, 'modules');
/** Собранные экраны (при сборке frontend/dist копируется в backend/public) */
export const PUBLIC_DIR = join(SERVER_DIR, 'public');
