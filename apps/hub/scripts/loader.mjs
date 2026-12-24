// Загрузчик собранного сервера: сборка кладёт его в dist/index.js (учебник, глава 72).
import { existsSync, readFileSync } from 'node:fs';
import module from 'node:module';
import { fileURLToPath } from 'node:url';

// Код, разобранный ещё при сборке, второй раз не разбираем (Node 22.8+; на более старом — просто без кеша)
module.enableCompileCache?.(fileURLToPath(new URL('./cache', import.meta.url)));

/**
 * Строки исходников в ошибках (журнал, Telegram). Встроенное process.setSourceMapsEnabled разбирает карту при каждом запуске, хотя нужна она
 * только при сбое, — на слабом процессоре это секунда-полторы. Здесь карта читается, когда у ошибки впервые спросили стек.
 */
const maps = new Map();
const mapOf = (url) => {
  if (!maps.has(url)) {
    const file = new URL(`${url}.map`);
    maps.set(url, existsSync(file) ? new module.SourceMap(JSON.parse(readFileSync(file, 'utf8'))) : null);
  }
  return maps.get(url);
};
const here = new URL('.', import.meta.url).href;
Error.prepareStackTrace = (err, frames) => {
  let head = 'Error';
  try {
    head = String(err);
  } catch {
    // у объекта нет текста — остаётся просто «Error»
  }
  return [
    head,
    ...frames.map((f) => {
      const text = String(f);
      try {
        const [url, line, column] = [f.getFileName(), f.getLineNumber(), f.getColumnNumber()];
        if (!url?.startsWith(here)) return text;
        const at = mapOf(url)?.findEntry(line - 1, column - 1);
        return at?.originalSource ? text.replace(`${url}:${line}:${column}`, `${new URL(at.originalSource, url).href}:${at.originalLine + 1}:${at.originalColumn + 1}`) : text;
      } catch {
        return text;
      }
    }),
  ].join('\n    at ');
};

await import(new URL('./server.js', import.meta.url).href);
