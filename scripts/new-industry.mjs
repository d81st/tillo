#!/usr/bin/env node
/**
 * Заготовка новой отрасли Tillo (шаг 8 плана платформы, docs/ADD_INDUSTRY.md).
 *
 *   node scripts/new-industry.mjs <ключ> "<Название>" [--icon=book] [--sphere=services] [--desc="…"] [--dry]
 *
 * Создаёт модуль «записи с клиентом, суммой, статусом и оплатой в общую кассу»: на сервере — папку
 * backend/src/industries/<ключ>/ (описание модуля, схема, сервис, адреса, часть отчёта, миграция), на экране —
 * frontend/src/industries/<ключ>/ (страница, запросы, описание экрана) — и подключает их в четырёх местах сборки:
 * каталог (catalog/directions.ts), адреса (app.ts), части модулей сервера (modules.ts) и экрана (app/modules.ts).
 * Ядро больше нигде не меняется. Повторный запуск с тем же ключом ничего не делает.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tpl = path.join(root, 'scripts', 'industry-template');
const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true]; }));
const [key, label] = args.filter((a) => !a.startsWith('--'));
const fail = (msg) => { console.error(`Ошибка: ${msg}`); process.exit(1); };

if (!key || !label) fail('нужны ключ и название: node scripts/new-industry.mjs expertise "Автоэкспертиза"');
if (!/^[a-z][a-z0-9]{2,15}$/.test(key)) fail('ключ — латиница в нижнем регистре и цифры, 3–16 знаков, без подчёркиваний (он станет частью имён таблиц и адресов)');
if (/['"`\\$]/.test(label)) fail('в названии нельзя кавычки и спецсимволы');
const icon = flags.icon ?? 'book';
const sphere = flags.sphere ?? 'services';
const desc = flags.desc ?? `${label}: записи, статусы и оплата в общую кассу`;
const dry = !!flags.dry;
if (/['"`\\$]/.test(`${icon}${sphere}${desc}`)) fail('в значках, сфере и описании нельзя кавычки и спецсимволы');

const pascal = key[0].toUpperCase() + key.slice(1);
const vars = { __KEY__: key, __PASCAL__: pascal, __UPPER__: key.toUpperCase(), __LABEL__: label, __ICON__: icon, __SPHERE__: sphere, __DESC__: desc };
const fill = (s) => Object.entries(vars).reduce((t, [k, v]) => t.split(k).join(v), s);

const be = path.join(root, 'backend', 'src');
const fe = path.join(root, 'frontend', 'src');
const files = {
  [path.join(be, 'industries', key, 'index.ts')]: 'backend/index.ts.tpl',
  [path.join(be, 'industries', key, `${key}.manifest.ts`)]: 'backend/manifest.ts.tpl',
  [path.join(be, 'industries', key, `${key}.types.ts`)]: 'backend/types.ts.tpl',
  [path.join(be, 'industries', key, `${key}.schema.ts`)]: 'backend/schema.ts.tpl',
  [path.join(be, 'industries', key, `${key}.service.ts`)]: 'backend/service.ts.tpl',
  [path.join(be, 'industries', key, `${key}.routes.ts`)]: 'backend/routes.ts.tpl',
  [path.join(be, 'industries', key, `${key}.report.ts`)]: 'backend/report.ts.tpl',
  [path.join(fe, 'industries', key, 'index.ts')]: 'frontend/index.ts.tpl',
  [path.join(fe, 'industries', key, `${key}.api.ts`)]: 'frontend/api.ts.tpl',
  [path.join(fe, 'industries', key, `${key}.types.ts`)]: 'frontend/types.ts.tpl',
  [path.join(fe, 'industries', key, `${key}.page.tsx`)]: 'frontend/page.tsx.tpl',
  [path.join(fe, 'industries', key, `${key}.screen.ts`)]: 'frontend/screen.ts.tpl',
};

/** Следующий свободный номер миграции по всем папкам сразу (нумерация общая) */
function nextMigration() {
  let max = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^\d{3}_.+\.sql$/.test(e.name) && dir.endsWith('migrations')) max = Math.max(max, Number(e.name.slice(0, 3)));
    }
  };
  walk(be);
  return String(max + 1).padStart(3, '0');
}

// Места сборки: каждое — файл, регулярное выражение, что вставить
const lastImport = (re) => (src) => { const all = [...src.matchAll(re)]; const m = all[all.length - 1]; return m ? m.index + m[0].length : -1; };
const edits = [
  {
    file: path.join(be, 'catalog', 'directions.ts'),
    steps: [
      { find: lastImport(/^import \{ \w+_MODULE \} from '[^']+\.manifest\.js';\n/gm), text: `import { ${vars.__UPPER__}_MODULE } from '../industries/${key}/${key}.manifest.js';\n` },
      { find: (s) => { const i = s.indexOf('  SHIFTS_MODULE,\n'); return i; }, text: `  ${vars.__UPPER__}_MODULE,\n`, before: true },
      { find: (s) => s.indexOf('] as const satisfies ReadonlyArray<{ sphere: Sphere;'), text: `  { value: '${key}', sphere: '${sphere}', label: '${label}', desc: '${desc}', icon: '${icon}', modules: ['${key}', 'shifts', 'expenses'], directions: ['${key}'] },\n`, before: true },
    ],
    done: (s) => s.includes(`${vars.__UPPER__}_MODULE`),
  },
  {
    file: path.join(be, 'app.ts'),
    steps: [
      { find: lastImport(/^import \{[^}]+\} from '\.\/industries\/[^']+';\n/gm), text: `import { ${key}Router } from './industries/${key}/index.js';\n` },
      { find: (s) => s.indexOf("  app.use('/api/devices', devicesRouter);"), text: `  app.use('/api/${key}', ${key}Router);\n`, before: true },
    ],
    done: (s) => s.includes(`${key}Router`),
  },
  {
    file: path.join(be, 'modules.ts'),
    steps: [
      { find: lastImport(/^import \{[^}]+\} from '\.\/industries\/[^']+';\n/gm), text: `import { ${key}Report } from './industries/${key}/index.js';\n` },
      { replace: /(for \(const part of \[[^\]]*?)\]\) \{/, with: `$1, ${key}Report]) {` },
    ],
    done: (s) => s.includes(`${key}Report`),
  },
  {
    file: path.join(fe, 'app', 'modules.ts'),
    steps: [
      { find: lastImport(/^import \{ \w+ \} from '\.\.\/industries\/[^']+\.screen';\n/gm), text: `import { ${key}Screen } from '../industries/${key}/${key}.screen';\n` },
      { replace: /(for \(const s of \[[^\]]*?)\]\) \{/, with: `$1, ${key}Screen]) {` },
    ],
    done: (s) => s.includes(`${key}Screen`),
  },
];

const exists = fs.existsSync(path.join(be, 'industries', key));
const wired = edits.every((e) => e.done(fs.readFileSync(e.file, 'utf8')));
if (exists && wired) {
  console.log(`Отрасль «${key}» уже создана и подключена — ничего не делаю.`);
  process.exit(0);
}
if (exists) fail(`папка backend/src/industries/${key} уже есть, но не подключена полностью: подключите вручную (docs/ADD_INDUSTRY.md)`);
if (fs.existsSync(path.join(fe, 'industries', key))) fail(`папка frontend/src/industries/${key} уже есть`);

// Сначала считаем все правки в памяти: не нашли место сборки — не меняем ничего
const planned = [];
for (const e of edits) {
  let s = fs.readFileSync(e.file, 'utf8');
  if (e.done(s)) fail(`${path.relative(root, e.file)} уже содержит «${key}», а папки отрасли нет — уберите следы и запустите снова`);
  for (const st of e.steps) {
    if (st.replace) {
      if (!st.replace.test(s)) fail(`не нашёл место сборки в ${path.relative(root, e.file)} (${st.replace}) — подключите вручную по docs/ADD_INDUSTRY.md`);
      s = s.replace(st.replace, st.with);
    } else {
      const i = st.find(s);
      if (i < 0) fail(`не нашёл место сборки в ${path.relative(root, e.file)} — подключите вручную по docs/ADD_INDUSTRY.md`);
      s = s.slice(0, i) + st.text + s.slice(i);
    }
  }
  planned.push([e.file, s]);
}

const num = nextMigration();
const migration = path.join(be, 'industries', key, 'migrations', `${num}_${key}.sql`);
if (dry) {
  console.log(`Будет создано ${Object.keys(files).length + 1} файлов, миграция ${num}, изменено ${planned.length} файла сборки.`);
  process.exit(0);
}
for (const [dest, src] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, fill(fs.readFileSync(path.join(tpl, src), 'utf8')));
}
fs.mkdirSync(path.dirname(migration), { recursive: true });
fs.writeFileSync(migration, fill(fs.readFileSync(path.join(tpl, 'backend', 'migration.sql.tpl'), 'utf8')));
for (const [file, text] of planned) fs.writeFileSync(file, text);

console.log(`Отрасль «${label}» (${key}) создана:
  сервер  backend/src/industries/${key}/ (+ migrations/${num}_${key}.sql)
  экран   frontend/src/industries/${key}/
  подключено: catalog/directions.ts, app.ts, modules.ts, frontend app/modules.ts

Дальше: проверки (cd backend && npx tsc --noEmit; cd ../frontend && npx tsc -b), потом доработать под отрасль — docs/ADD_INDUSTRY.md.`);
