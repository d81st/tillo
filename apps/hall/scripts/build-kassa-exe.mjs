// Касса одним файлом: TilloKassa.exe (Windows) / TilloKassa (Linux, для проверок) — Node SEA.
//   node scripts/build-kassa-exe.mjs [--out dist/TilloKassa.exe]
// Внутри файла: движок Node.js (тот, которым запущена сборка), касса (esbuild, сжатая) и экран кассы (apps/hall/app/dist как ресурсы ui/<имя>).
// Экран должен быть собран заранее: npm run ui:build. Кроме ресурсов, внутри ничего секретного нет — ключи и база снаружи.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const hall = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--out');
const out = resolve(i > 0 ? process.argv[i + 1] : join(hall, 'dist', process.platform === 'win32' ? 'TilloKassa.exe' : 'TilloKassa'));
const work = join(hall, 'dist', 'sea');
const uiDist = join(hall, 'app', 'dist');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(dirname(out), { recursive: true });

// 1. Касса в один сжатый файл (CommonJS: SEA запускает обычный скрипт). import.meta.url в одном файле не нужен — подставляем путь файла
await build({
  entryPoints: [join(hall, 'src', 'main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  minify: true,
  outfile: join(work, 'kassa.cjs'),
  external: ['bufferutil', 'utf-8-validate'],
  define: { 'import.meta.url': '__tilloUrl' },
  banner: { js: "const __tilloUrl = require('node:url').pathToFileURL(__filename).href;" },
  logLevel: 'warning',
});

// 2. Экран кассы — ресурсами
const assets = {};
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else assets[`ui/${relative(uiDist, p).split('\\').join('/')}`] = p;
  }
})(uiDist);
if (!assets['ui/index.html']) throw new Error('Экран кассы не собран: сначала npm run ui:build');

// 3. SEA: ресурсы и сама касса → blob → в копию node
const config = join(work, 'sea-config.json');
writeFileSync(config, JSON.stringify({ main: join(work, 'kassa.cjs'), output: join(work, 'sea.blob'), disableExperimentalSEAWarning: true, useCodeCache: false, assets }));
execFileSync(process.execPath, ['--experimental-sea-config', config], { stdio: 'inherit' });
copyFileSync(process.execPath, out);
if (process.platform === 'win32') {
  // У node.exe есть подпись Microsoft — после вставки она недействительна; снимаем (если signtool есть)
  try {
    execFileSync('signtool', ['remove', '/s', out], { stdio: 'ignore' });
  } catch {
    /* signtool нет — postject справится и так */
  }
}
const postject = join(hall, 'node_modules', 'postject', 'dist', 'cli.js');
const args = [postject, out, 'NODE_SEA_BLOB', join(work, 'sea.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'];
if (process.platform === 'darwin') args.push('--macho-segment-name', 'NODE_SEA');
execFileSync(process.execPath, args, { stdio: 'inherit' });
console.log(`Готово: ${out} (${(statSync(out).size / 1048576).toFixed(0)} МБ, экран кассы внутри: ${Object.keys(assets).length} файлов)`);
