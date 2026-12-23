//! Сервер зала ПК-клуба на Rust. Переносится по частям; работает в клубах пока сервер на Node.js (`apps/hall/src`),
//! и правильный ответ — его. Каждая часть сверяется с ним случай в случай: `cases/record.ts` прогоняет одни и те же
//! данные через TypeScript, проверки в `tests/` — через Rust.
//!
//! Перенесено: [`billing`] — деньги и время, [`protocol`] — сообщения «касса ↔ игровой ПК», [`db`] — база,
//! [`secrets`] — секреты в ней, [`backup`] — копии и восстановление, [`hall`] — всё, что решает зал, [`net`] — связь с компьютерами,
//! экраном и сайтом, [`life`] — запуск и перезапуск, `service` — служба Windows, [`show`] — показ владельцу клуба.

pub mod backup;
pub mod billing;
mod check;
pub mod db;
pub mod errors;
pub mod hall;
pub mod home;
pub mod journal;
pub mod keys;
pub mod license;
pub mod life;
pub mod net;
#[cfg(debug_assertions)]
mod plans;
pub mod protocol;
pub mod secrets;
#[cfg(windows)]
pub mod service;
pub mod show;
mod time;
pub mod updates;
mod words;

/// Часы клуба: Ташкент, +5 часов
pub const TZ: i64 = 300;

/// Время компьютера, мс
pub fn now() -> i64 {
    let past = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    past.ok().and_then(|d| i64::try_from(d.as_millis()).ok()).unwrap_or(0)
}
