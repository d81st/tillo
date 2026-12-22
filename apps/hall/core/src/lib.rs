//! Сервер зала ПК-клуба на Rust. Переносится по частям; работает в клубах пока сервер на Node.js (`apps/hall/src`),
//! и правильный ответ — его. Каждая часть сверяется с ним случай в случай: `cases/record.ts` прогоняет одни и те же
//! данные через TypeScript, проверки в `tests/` — через Rust.
//!
//! Перенесено: [`billing`] — деньги и время, [`protocol`] — сообщения «касса ↔ игровой ПК», [`db`] — база,
//! [`secrets`] — секреты в ней, [`backup`] — копии и восстановление, [`hall`] — всё, что решает зал, [`net`] — связь с компьютерами.

pub mod backup;
pub mod billing;
mod check;
pub mod db;
pub mod errors;
pub mod hall;
pub mod keys;
pub mod license;
pub mod net;
#[cfg(debug_assertions)]
mod plans;
pub mod protocol;
pub mod secrets;
mod time;
pub mod updates;
mod words;
