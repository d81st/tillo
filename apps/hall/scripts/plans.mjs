import { DatabaseSync } from 'node:sqlite';

/**
 * Защита в проверках: запрос кассы, который читает растущую таблицу целиком, — ошибка. За год в базе сто тысяч сессий, и
 * то, что на пустой базе мгновенно, останавливает кассу на секунды (учебник, глава 52). Подключается к тестам через --import;
 * в самой кассе этого нет. На Rust то же самое делает `core/src/plans.rs`.
 */
const GROWS = ['sessions', 'session_blocks', 'session_segments', 'events', 'money', 'guest_ops', 'bar_sales', 'bar_items', 'link_breaks', 'game_launches', 'bookings', 'online_topups'];
/** Указатели только на малую часть строк: идущее сейчас и ещё не отправленное */
const SMALL = /USING (COVERING )?INDEX (uq_sessions_one_per_\w+|idx_\w+_unsynced|idx_online_topups_wait|idx_bookings_pc|idx_link_breaks_open)\b/;

/** Чем плох запрос; пусто — хорош */
function trouble(db, sql) {
  // Последние N по номеру — чтение с конца, дальше N не идёт
  if (!/^\s*(SELECT|UPDATE|DELETE|INSERT|WITH)\b/i.test(sql) || /ORDER BY (\w\.)?id DESC\s+LIMIT/i.test(sql)) return '';
  const names = new Map(GROWS.map((t) => [t, t]));
  for (const [, table, alias] of sql.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)) if (GROWS.includes(table) && alias) names.set(alias, table);
  const numbered = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
  const params = Array(numbered || (sql.match(/\?/g) ?? []).length).fill(null);
  const steps = plain.call(db, `EXPLAIN QUERY PLAN ${sql}`).all(...params).map((r) => String(r.detail));
  return steps.filter((d) => /^SCAN /.test(d) && names.has(d.split(' ')[1]) && !SMALL.test(d)).join('; ');
}

const plain = DatabaseSync.prototype.prepare;
const seen = new Set();
DatabaseSync.prototype.prepare = function prepare(sql) {
  if (!seen.has(sql)) {
    seen.add(sql);
    // Считаются запросы самой кассы, а не проверок
    const caller = (new Error().stack ?? '').split('\n').slice(2).find((l) => !/\/db\.ts/.test(l)) ?? '';
    if (/\/src\/\w+(-\w+)?\.ts/.test(caller)) {
      const bad = trouble(this, sql);
      if (bad) throw new Error(`Запрос читает растущую таблицу целиком (${bad}): ${sql}`);
    }
  }
  return plain.call(this, sql);
};
