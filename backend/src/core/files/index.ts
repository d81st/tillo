export { filesRouter } from './files.routes.js';
/** Подключить владельца вложений — вид дела, к которому можно прикладывать файлы (подключение — src/modules.ts) */
export { registerFileOwner } from './files.owners.js';
export type { FileOwner, FileKind, FileView } from './files.types.js';
