// Сборка сервера одним файлом (esbuild): dist/server.js — сам сервер, dist/migrate.js — миграции отдельной командой,
// dist/index.js — маленький загрузчик: включает карты исходников (ошибки в журнале и в Telegram — со строками
// исходников) и подгружает сервер. Имя index.js ждёт команда запуска в настройках Render: `cd backend && node dist/index.js`.
// Пакеты из node_modules не вшиваются (на сервере они установлены), а свой код — и backend/src, и modules/ (отрасли
// в одной папке), и короткие пути из tsconfig (@modules/…) — собирается в один файл. Типы проверяет tsc --noEmit отдельно.
import { build } from 'esbuild';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
rmSync(new URL('../dist', import.meta.url), { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { server: 'src/index.ts', migrate: 'src/db/migrate.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  sourcemap: 'linked',
  logLevel: 'warning',
});
// Карты исходников надо включить до загрузки сервера: Node запоминает их только для файлов, загруженных после включения
writeFileSync(
  new URL('../dist/index.js', import.meta.url),
  "// Создан scripts/build-server.mjs\nprocess.setSourceMapsEnabled(true);\nawait import('./server.js');\n",
);
console.log('Сервер собран: dist/index.js (загрузчик) → dist/server.js, dist/migrate.js');
