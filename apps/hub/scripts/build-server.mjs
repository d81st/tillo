// Сборка сервера одним файлом (esbuild): dist/server.js — сам сервер, dist/migrate.js — миграции отдельной командой,
// dist/index.js — маленький загрузчик: включает карты исходников (ошибки в журнале и в Telegram — со строками
// исходников) и подгружает сервер. Имя index.js ждёт scripts/start.sh (запуск на Render).
// Пакеты из node_modules не вшиваются (на сервере они установлены), а свой код — и apps/hub/src, и modules/ (отрасли
// в одной папке), и короткие пути из tsconfig (@modules/…), и свои пакеты из packages/ (@tillo/rpc: в них исходники на
// TypeScript, Node их не запустит) — собирается в один файл. Типы проверяет tsc --noEmit отдельно.
import { build } from 'esbuild';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * Свои пути — вшить, а не оставить внешними (packages: 'external' считает пакетом всё, что не начинается с точки):
 * - @tillo/… — свои пакеты: файл по полю exports их package.json, как это делает Node;
 * - @hub/kit и @modules/… — короткие пути из tsconfig. esbuild берёт tsconfig ближайший к файлу, а у modules/ своего
 *   нет: без этого импорт из модуля молча стал бы «внешним пакетом» и сервер упал бы при запуске.
 */
const ownPackages = {
  name: 'own-packages',
  setup(b) {
    b.onResolve({ filter: /^@tillo\// }, (args) => ({ path: createRequire(args.importer || root).resolve(args.path) }));
    b.onResolve({ filter: /^@hub\/kit$/ }, () => ({ path: join(root, 'src/kit.ts') }));
    b.onResolve({ filter: /^@modules\// }, (args) => ({ path: join(root, '../../modules', args.path.slice('@modules/'.length).replace(/\.js$/, '.ts')) }));
  },
};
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
  plugins: [ownPackages],
  sourcemap: 'linked',
  logLevel: 'warning',
});
// Карты исходников надо включить до загрузки сервера: Node запоминает их только для файлов, загруженных после включения
writeFileSync(
  new URL('../dist/index.js', import.meta.url),
  "// Создан scripts/build-server.mjs\nprocess.setSourceMapsEnabled(true);\nawait import('./server.js');\n",
);
console.log('Сервер собран: dist/index.js (загрузчик) → dist/server.js, dist/migrate.js');
