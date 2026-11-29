import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
// Модули читают настройки сервера при загрузке; к базе эти проверки не ходят
process.env.DATABASE_URL ??= 'postgresql://unused@localhost/unused';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

test('части отчётов отраслей подключаются один раз, строки кассы не спорят', async () => {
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

test('ядро не импортирует модули отраслей — отрасли приходят частями через src/modules.ts', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
  for (const f of walk(join(here, 'core'))) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /from '[^']*industries\//, f.slice(here.length));
  }
});

test('разделы бота: у каждого свой модуль, ссылки и кнопки не повторяются', async () => {
  const { registerModules } = await import('./modules.js');
  const { botSections } = await import('./core/telegram/index.js');
  registerModules();
  const list = botSections();
  assert.ok(list.length >= 4);
  assert.equal(new Set(list.map((s) => s.module)).size, list.length);
  const prefixes = list.flatMap((s) => (s.deepLink ? [s.deepLink.prefix] : []));
  assert.equal(new Set(prefixes).size, prefixes.length);
  const buttons = list.flatMap((s) => (s.commands ?? []).flatMap((c) => (c.button ? [c.button] : [])));
  assert.equal(new Set(buttons).size, buttons.length);
});
