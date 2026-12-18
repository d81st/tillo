// Сборка сервера одним файлом (esbuild): dist/server.mjs — сам сервер, dist/migrate.mjs — миграции отдельной командой.
// Пакеты из node_modules не вшиваются (на сервере они установлены), а свой код — и backend/src, и modules/ (отрасли
// в одной папке), и короткие пути из tsconfig (@modules/…) — собирается в один файл. Типы проверяет tsc --noEmit отдельно.
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
rmSync(new URL('../dist', import.meta.url), { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { server: 'src/index.ts', migrate: 'src/db/migrate.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  sourcemap: 'linked',
  logLevel: 'warning',
});
console.log('Сервер собран: dist/server.mjs, dist/migrate.mjs');
