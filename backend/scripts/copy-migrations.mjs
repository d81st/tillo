// tsc не копирует .sql — переносим миграции в dist, чтобы `node dist/...` их нашёл:
// ядро (src/db/migrations) и папки migrations модулей отраслей (src/industries/**/migrations)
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
    if (e.name === 'migrations') dirs.push(join(rel, e.name));
    else walk(join(rel, e.name));
  }
};
walk('industries');
for (const d of dirs) cpSync(join(src, d), join(dist, d), { recursive: true });
console.log(`Migrations copied to dist: ${dirs.join(', ')}`);
