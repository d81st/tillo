//! Защита в сборке для проверок: запрос, который читает растущую таблицу целиком, — отказ. За год в базе сто тысяч сессий, и
//! то, что на пустой базе мгновенно, останавливает кассу на секунды (учебник, глава 52). В готовой программе этого нет.
//! То же для Node.js — `apps/hall/scripts/plans.mjs`.

use std::cell::RefCell;
use std::collections::HashSet;

use rusqlite::Connection;

const GROWS: [&str; 12] = [
    "sessions",
    "session_blocks",
    "session_segments",
    "events",
    "money",
    "guest_ops",
    "bar_sales",
    "bar_items",
    "link_breaks",
    "game_launches",
    "bookings",
    "online_topups",
];
/// Указатели только на малую часть строк: идущее сейчас и ещё не отправленное
const SMALL: [&str; 6] =
    ["uq_sessions_one_per_pc", "uq_sessions_one_per_guest", "idx_bar_sales_unsynced", "idx_online_topups_wait", "idx_bookings_pc", "idx_link_breaks_open"];

thread_local! {
    static SEEN: RefCell<HashSet<String>> = RefCell::default();
}

/// Псевдоним таблицы в запросе → сама таблица
fn grows(sql: &str, name: &str) -> bool {
    let words: Vec<&str> = sql.split(|c: char| !c.is_alphanumeric() && c != '_').filter(|w| !w.is_empty()).collect();
    GROWS.contains(&name) || words.windows(2).any(|w| w[1] == name && GROWS.contains(&w[0]))
}

/// Чем плох запрос; пусто — хорош
fn trouble(c: &Connection, sql: &str) -> rusqlite::Result<Vec<String>> {
    // Последние N по номеру — чтение с конца, дальше N не идёт
    if sql.contains("id DESC LIMIT") && !sql.contains(", id DESC LIMIT") {
        return Ok(Vec::new());
    }
    let mut q = c.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))?;
    let mut rows = q.raw_query();
    let mut bad = Vec::new();
    while let Some(r) = rows.next()? {
        let step: String = r.get("detail")?;
        let whole = step.strip_prefix("SCAN ").and_then(|s| s.split(' ').next()).is_some_and(|t| grows(sql, t));
        if whole && !SMALL.iter().any(|i| step.ends_with(i)) && !step.ends_with("_unsynced") {
            bad.push(step);
        }
    }
    Ok(bad)
}

pub fn check(c: &Connection, sql: &str) {
    if SEEN.with_borrow_mut(|s| s.insert(sql.to_owned())) {
        let bad = trouble(c, sql).unwrap_or_default();
        assert!(bad.is_empty(), "запрос читает растущую таблицу целиком {bad:?}: {sql}");
    }
}
