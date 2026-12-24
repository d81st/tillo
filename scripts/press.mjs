// node scripts/press.mjs <папка> — рядом с каждым файлом сайта положить сжатые копии .br и .gz: один раз при сборке и на самом сильном сжатии.
// Сервер отдаёт готовое (apps/hub/src/http/fallback.ts), а не сжимает одно и то же на каждый запрос (учебник, глава 72).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants as z, gzip } from 'node:zlib';

const files = readdirSync(process.argv[2], { recursive: true, withFileTypes: true })
  // Картинки и шрифты уже сжаты внутри; index.html — маленький и отдаётся через SPA-переход
  .filter((e) => e.isFile() && /\.(js|css|svg|json|webmanifest)$/.test(e.name))
  .map((e) => join(e.parentPath ?? e.path, e.name));
let [before, after] = [0, 0];
await Promise.all(
  files.map(async (file) => {
    const raw = readFileSync(file);
    const br = await promisify(brotliCompress)(raw, { params: { [z.BROTLI_PARAM_MODE]: z.BROTLI_MODE_TEXT, [z.BROTLI_PARAM_SIZE_HINT]: raw.length } });
    if (br.length >= raw.length) return;
    writeFileSync(`${file}.br`, br);
    writeFileSync(`${file}.gz`, await promisify(gzip)(raw, { level: 9 }));
    before += raw.length;
    after += br.length;
  }),
);
console.log(`Сжато файлов: ${files.length}, ${Math.round(before / 1024)} КБ → ${Math.round(after / 1024)} КБ`);
