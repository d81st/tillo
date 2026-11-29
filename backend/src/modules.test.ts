import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const here = new URL('.', import.meta.url).pathname;

test('части отчётов отраслей подключаются один раз, строки кассы не спорят', async () => {
  // Модули читают настройки сервера при загрузке; к базе этот тест не ходит
  process.env.DATABASE_URL ??= 'postgresql://unused@localhost/unused';
  process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
  const { registerModules } = await import('./modules.js');
  const { reportParts } = await import('./core/reports/index.js');
  registerModules();
  registerModules();
  const parts = reportParts();
  assert.ok(parts.length >= 9);
  assert.equal(new Set(parts.map((p) => p.module)).size, parts.length);
  // Одна и та же оплата (source + условие) не может идти в разные строки кассы
  const lines = new Map<string, string>();
  for (const l of parts.flatMap((p) => p.payments ?? [])) {
    const k = `${l.source}|${l.when ?? ''}`;
    assert.equal(lines.get(k) ?? l.channel, l.channel, `оплата ${k}`);
    lines.set(k, l.channel);
  }
});

test('отчёты ядра не импортируют модули отраслей — отрасли приходят частями через src/modules.ts', () => {
  const dir = join(here, 'core', 'reports');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /from '[^']*industries\//, f);
  }
});
