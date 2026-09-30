// tsc не копирует .sql — переносим миграции в dist, чтобы `node dist/...` их нашёл
import { cpSync } from 'node:fs';
cpSync(new URL('../src/db/migrations', import.meta.url), new URL('../dist/db/migrations', import.meta.url), { recursive: true });
console.log('Migrations copied to dist/db/migrations');
