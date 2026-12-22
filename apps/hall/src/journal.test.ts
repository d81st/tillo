import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/** Журнал кассы читает владелец клуба: у каждого события должны быть слова, а не «booking.add» */
test('каждое событие журнала описано словами', () => {
  const src = new URL('./', import.meta.url);
  const kinds = new Set<string>();
  for (const name of readdirSync(src).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
    for (const line of readFileSync(new URL(name, src), 'utf8').split('\n')) {
      if (/\.(log|note|logSecurity)\(/.test(line)) for (const m of line.matchAll(/'([a-z_]+(?:\.[a-z_]+)+)'/g)) kinds.add(m[1]);
    }
  }
  assert.ok(kinds.size > 40, `событий нашлось ${kinds.size}`);
  const words = readFileSync(new URL('../app/src/features/history/journal.ts', src), 'utf8');
  assert.deepEqual([...kinds].filter((k) => !words.includes(`case '${k}':`)), []);
});
