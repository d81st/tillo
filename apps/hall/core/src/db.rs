//! Локальная база сервера зала — тот же файл SQLite, что у сервера на Node.js: любой из двух открывает базу другого.
//!
//! Шаги схемы второй раз не описаны: `schema.sql` пишет `npm run core:cases` из `apps/hall/src/db.ts`.

use std::path::Path;

use rusqlite::{Connection, Transaction, TransactionBehavior};

use crate::errors::Result;

/// Шаги по порядку, каждый — после строки `-- >>> шаг N`
fn steps() -> impl Iterator<Item = &'static str> {
    include_str!("schema.sql").split("-- >>> шаг ").skip(1).map(|s| s.split_once('\n').map_or("", |(_, sql)| sql))
}

pub struct Db(Connection);

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;")?;
        // Обычно помнятся 16 разобранных запросов, а карта зала с сессиями задаёт больше: каждый раз разбирались бы заново
        conn.set_prepared_statement_cache_capacity(256);
        let mut db = Self(conn);
        db.migrate()?;
        Ok(db)
    }

    /// Запросы вне транзакции
    pub fn conn(&self) -> &Connection {
        &self.0
    }

    /// Всё или ничего: ошибка (и паника) внутри — откат. `&mut` не даёт начать вторую транзакцию внутри первой
    pub fn tx<T>(&mut self, f: impl FnOnce(&Transaction) -> Result<T>) -> Result<T> {
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    pub fn version(&self) -> Result<usize> {
        Ok(self.0.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_version", [], |r| r.get(0))?)
    }

    fn migrate(&mut self) -> Result<()> {
        self.0.execute_batch("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)")?;
        let cur = self.version()?;
        for (i, sql) in steps().enumerate().skip(cur) {
            self.tx(|tx| {
                tx.execute_batch(sql)?;
                tx.execute("INSERT INTO schema_version (version) VALUES (?1)", [i + 1])?;
                Ok(())
            })?;
        }
        Ok(())
    }
}
