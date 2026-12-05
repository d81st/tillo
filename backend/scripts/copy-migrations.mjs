// tsc не копирует .sql и бланки .docx — переносим их в dist, чтобы `node dist/...` их нашёл:
// миграции ядра (src/db/migrations), папки migrations и templates модулей отраслей (src/industries/**)
import { cpSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src', import.meta.url));
const dist = fileURLToPath(new URL('../dist', import.meta.url));
const dirs = ['db/migrations'];
const walk = (rel) => {
  const dir = join(src, rel);
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    if (e.name === 'migrations' || e.name === 'templates') dirs.push(join(rel, e.name));
    else walk(join(rel, e.name));
  }
};
walk('industries');
for (const d of dirs) cpSync(join(src, d), join(dist, d), { recursive: true });
console.log(`Migrations and templates copied to dist: ${dirs.join(', ')}`);
