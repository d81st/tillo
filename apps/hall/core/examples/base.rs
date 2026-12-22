//! Рука Rust в проверках с Node.js (`cases/base.test.ts`): одна команда — одно действие с базой, ответ — JSON.
//! Процесс выходит, не закрывая базу, — как при выключении света.
#![allow(clippy::unwrap_used, reason = "инструмент проверки: упасть — это и есть ответ")]

use std::path::Path;

use rusqlite::types::ValueRef;
use serde_json::{Map, Value, json};
use tillo_hall_core::backup::{self, Backups, Kind};
use tillo_hall_core::db::Db;
use tillo_hall_core::errors::{Error, Result};
use tillo_hall_core::secrets::Sealer;

const TZ: i64 = 300;

fn dump(db: &Db) -> Result<Value> {
    let c = db.conn();
    let mut tables = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")?;
    let names: Vec<String> = tables.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    let mut out = Map::new();
    for name in names {
        let mut q = c.prepare(&format!("SELECT * FROM {name} ORDER BY rowid"))?;
        let cols: Vec<String> = q.column_names().into_iter().map(str::to_owned).collect();
        let rows: Vec<Value> = q
            .query_map([], |r| {
                cols.iter()
                    .enumerate()
                    .map(|(i, col)| {
                        let v = match r.get_ref(i)? {
                            ValueRef::Null => Value::Null,
                            ValueRef::Integer(n) => json!(n),
                            ValueRef::Text(t) => json!(std::str::from_utf8(t).unwrap()),
                            other => panic!("{name}.{col}: {other:?}"),
                        };
                        Ok((col.clone(), v))
                    })
                    .collect::<rusqlite::Result<Map<_, _>>>()
                    .map(Value::Object)
            })?
            .collect::<rusqlite::Result<_>>()?;
        out.insert(name, Value::Array(rows));
    }
    Ok(Value::Object(out))
}

/// Две записи: первая — целиком, вторая — с ошибкой посередине, от неё не должно остаться ничего
fn write(db: &mut Db) -> Result<Value> {
    let insert = "INSERT INTO events (at, kind, data) VALUES (?1, 'rust', ?2)";
    db.tx(|tx| (0..100).try_for_each(|i| tx.execute(insert, (i, "{\"имя\":\"Бек\"}")).map(drop)).map_err(Error::from))?;
    let failed: Result<()> = db.tx(|tx| {
        tx.execute(insert, (-1, "{}"))?;
        tx.execute(
            "INSERT INTO sessions (ext_id, pc_id, pc_name, zone, mode, status, tariff, started_at) VALUES ('x', 999, '', '', 'time', 'done', '', 0)",
            [],
        )?;
        Ok(())
    });
    Ok(json!({ "refused": failed.is_err() }))
}

fn run(args: &[&str]) -> Result<Value> {
    let p = Path::new;
    let num = |s: &str| s.parse::<i64>().unwrap();
    Ok(match *args {
        ["migrate", db] => json!(Db::open(p(db))?.version()?),
        ["dump", db] => dump(&Db::open(p(db))?)?,
        ["write", db] => {
            let mut db = Db::open(p(db))?;
            let out = write(&mut db)?;
            println!("{out}");
            std::process::exit(0);
        }
        ["seal", key, text] => json!(Sealer::from_file(p(key))?.seal(text)),
        ["open", key, stored] => json!(Sealer::from_file(p(key))?.open(stored)),
        ["make", db, dir, now] => json!(Backups::new(db, dir, TZ).make(&Db::open(p(db))?, Kind::Manual, num(now))?),
        ["daily", db, dir, now] => json!(Backups::new(db, dir, TZ).ensure_daily(&Db::open(p(db))?, num(now))?),
        ["list", db, dir] => json!(Backups::new(db, dir, TZ).list()?),
        ["request", db, dir, name] => json!(Backups::new(db, dir, TZ).request_restore(name)?),
        ["pending", db, dir] => json!(Backups::new(db, dir, TZ).pending_restore()),
        ["cancel", db, dir] => json!(Backups::new(db, dir, TZ).cancel_restore()?),
        ["apply", db, dir, now] => json!(backup::apply_pending_restore(p(db), p(dir), num(now), TZ)?),
        _ => panic!("непонятная команда: {args:?}"),
    })
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let out = match run(&args.iter().map(String::as_str).collect::<Vec<_>>()) {
        Ok(v) => v,
        Err(Error::Hall { code, message }) => json!({ "code": code, "message": message }),
        Err(e) => json!({ "broken": e.to_string() }),
    };
    println!("{out}");
}
