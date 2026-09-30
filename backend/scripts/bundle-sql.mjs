// Собирает все миграции + начальные данные в один файл для Supabase SQL Editor.
// Запуск: npm run db:bundle  →  src/db/setup_supabase.sql
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../src/db/migrations/', import.meta.url);
const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
const parts = [
  '-- Полная установка Game Club: все миграции + начальные данные.',
  '-- Выполнить один раз в Supabase → SQL Editor (или просто `npm run db:migrate`).',
  '-- Файл сгенерирован командой `npm run db:bundle` — не редактируйте вручную.',
  '',
  'CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());',
  '',
];
for (const f of files) {
  parts.push(`-- ==================== ${f} ====================`);
  parts.push(`DO $bundle$ BEGIN IF NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '${f}') THEN`);
  parts.push(`EXECUTE $mig$\n${readFileSync(new URL(f, dir), 'utf8')}\n$mig$;`);
  parts.push(`INSERT INTO _migrations (name) VALUES ('${f}');`);
  parts.push('END IF; END $bundle$;');
  parts.push('');
}
parts.push(`-- Владелец по умолчанию: admin / admin123 — сразу смените пароль
INSERT INTO users (username, password_hash, full_name, role, discount_limit_pct)
VALUES ('admin', '$2a$10$a3yJUSwJGY0D3k6AVs.Gv.TNWoq.NJgRNqE3C5hvF6lv/SwfXYK/.', 'Владелец', 'owner', 100)
ON CONFLICT (username) DO NOTHING;

INSERT INTO stations (name, type, hourly_rate, sort_order)
SELECT * FROM (VALUES
  ('PS 1', 'ps', 15000, 1),
  ('PS 2', 'ps', 15000, 2),
  ('PS 3', 'ps', 15000, 3),
  ('PS 4', 'ps', 15000, 4),
  ('Бильярд 1', 'billiard', 40000, 5),
  ('Бильярд 2', 'billiard', 40000, 6)
) AS v(name, type, hourly_rate, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM stations);
`);
writeFileSync(new URL('../src/db/setup_supabase.sql', import.meta.url), parts.join('\n'));
console.log(`Bundled ${files.length} migrations into src/db/setup_supabase.sql`);
