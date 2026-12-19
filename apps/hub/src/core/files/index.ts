export { filesRoutes } from './files.routes.js';
/** Подключить владельца вложений — вид дела, к которому можно прикладывать файлы (подключение — src/modules.ts) */
export { registerFileOwner } from './files.owners.js';
/** Сколько файлов приложено к делу — для проверок «заполнено» в отраслях */
export { countFiles, countImagesMany, listEmbeddable, readStoredBytes } from './files.service.js';
export { filesEnabled } from './files.store.js';
export type { FileOwner } from './files.types.js';
