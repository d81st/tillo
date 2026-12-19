import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * Эта папка — единственный исходник формул для сервера и экрана. Пока в ней только чистый код, экран может подключать её
 * по псевдониму `@expertise-valuation`. Проверка не даёт случайно втянуть сюда базу, Node или чужие модули —
 * иначе сборка экрана сломалась бы или потянула лишнее.
 */
const dir = new URL('./', import.meta.url);
const shared = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'valuation.server.ts');

test('общие файлы формул: только свои файлы и справочники JSON, без Node и базы', () => {
  assert.ok(shared.includes('valuation.mbs15.ts') && shared.includes('index.ts'));
  for (const file of shared) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    for (const m of text.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      assert.ok(spec.startsWith('./valuation.') || spec === './valuation.js' || /^\.\/data\/[\w-]+\.json$/.test(spec), `${file}: недопустимый импорт «${spec}»`);
    }
    assert.ok(!/process\.env|require\(|\bfs\b|node:/.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), `${file}: обращение к Node`);
  }
});

const code = (file: string) => readFileSync(new URL(file, dir), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

test('сервер подключает большие нормы только в valuation.server.ts, а общий index.ts его не экспортирует', () => {
  assert.ok(!code('index.ts').includes('valuation.server'));
  assert.ok(!shared.some((f) => /norms-2013|norms-uz/.test(code(f))));
});
