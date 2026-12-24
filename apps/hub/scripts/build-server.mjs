// Сборка сервера (esbuild; учебник, главы 4 и 72): dist/server.js — сам сервер вместе с пакетами, рядом куски, которые грузятся по требованию
// (Word, справочники норм, описание API), dist/migrate.js — миграции отдельной командой, dist/index.js — загрузчик (scripts/loader.mjs).
// Собранному серверу папка node_modules не нужна — это проверяется здесь же: он складывается в пустой папке.
// Имя index.js ждёт scripts/start.sh (запуск на Render). Типы проверяет tsc --noEmit отдельно.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
/** Необязательные ускорители чужих пакетов: их нет и у нас в node_modules, пакеты обходятся без них */
const OPTIONAL = ['pg-native', 'bufferutil', 'utf-8-validate'];

/**
 * Свои пути:
 * - @tillo/… — свои пакеты: файл по полю exports их package.json, как это делает Node;
 * - @hub/kit и @modules/… — короткие пути из tsconfig. esbuild берёт tsconfig ближайший к файлу, а у modules/ своего нет.
 */
const ownPackages = {
  name: 'own-packages',
  setup(b) {
    b.onResolve({ filter: /^@tillo\// }, (args) => ({ path: createRequire(args.importer || root).resolve(args.path) }));
    b.onResolve({ filter: /^@hub\/kit$/ }, () => ({ path: join(root, 'src/kit.ts') }));
    b.onResolve({ filter: /^@modules\// }, (args) => ({ path: join(root, '../../modules', args.path.slice('@modules/'.length).replace(/\.js$/, '.ts')) }));
  },
};

rmSync(dist, { recursive: true, force: true });
const bundle = (entryPoints, more) =>
  build({
    absWorkingDir: root,
    entryPoints,
    outdir: 'dist',
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    external: OPTIONAL,
    plugins: [ownPackages],
    // Старые пакеты (CommonJS) зовут require('node:fs') — в модуле ESM его нужно дать
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
    // Карта — только соответствие строк, без самих исходников: они лежат рядом
    sourcemap: 'linked',
    sourcesContent: false,
    metafile: true,
    logLevel: 'warning',
    ...more,
  });
// Миграции — своей сборкой, без общих кусков: файл узнаёт себя по собственному адресу (src/db/migrate.ts)
const made = [await bundle({ server: 'src/index.ts' }, { splitting: true, chunkNames: '[name]-[hash]' }), await bundle({ migrate: 'src/db/migrate.ts' })];
copyFileSync(join(root, 'scripts/loader.mjs'), join(dist, 'index.js'));

// Всё ли внутри: наружу — только сам Node и необязательные ускорители (касается и кусков, которые при запуске не грузятся)
const known = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`), ...OPTIONAL]);
const outside = new Set(made.flatMap((r) => Object.values(r.metafile.outputs)).flatMap((o) => o.imports.filter((i) => i.external && !known.has(i.path)).map((i) => i.path)));
if (outside.size) throw new Error(`В сборку не вошли пакеты: ${[...outside].join(', ')}`);

/** Собранный сервер складывает всё приложение и выходит. Не вышло — сборка не прошла и на сайт не попадёт */
const check = (hub) =>
  execFileSync(process.execPath, ['dist/index.js', '--check'], {
    cwd: hub,
    stdio: 'inherit',
    env: { PATH: process.env.PATH, NODE_ENV: 'production', DATABASE_URL: 'postgresql://check@127.0.0.1:1/check', JWT_SECRET: 'build-check-build-check-build-check-1' },
  });
// 1) в пустой папке, где пакетов нет: сервер обошёлся своим
const alone = mkdtempSync(join(tmpdir(), 'tillo-check-'));
try {
  const hub = join(alone, 'apps/hub');
  mkdirSync(hub, { recursive: true });
  cpSync(dist, join(hub, 'dist'), { recursive: true });
  copyFileSync(join(root, 'package.json'), join(hub, 'package.json'));
  check(hub);
} finally {
  rmSync(alone, { recursive: true, force: true });
}
// 2) на своём месте: заодно Node запоминает разобранный код в dist/cache — на сайте он второй раз не разбирается (Node 22.8+)
check(root);

const kb = (f) => Math.round(statSync(join(dist, f)).size / 1024);
console.log(`Сервер собран: dist/server.js ${kb('server.js')} КБ, по требованию — ${readdirSync(dist).filter((f) => f.endsWith('.js') && !/^(index|server|migrate|chunk-)/.test(f)).map((f) => `${f.replace(/-[A-Z0-9]+\.js$/, '')} ${kb(f)} КБ`).join(', ')}`);
