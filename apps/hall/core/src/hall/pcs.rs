//! Компьютеры зала. Подключение (код, ключ) и включение по сети — со связью с ПК, отдельной частью.

use rusqlite::Connection;
use serde_json::json;

use super::sessions::open_on;
use super::{About, By, Hall, all, log, new_ext_id, one, run, trim};
use super::{bookings, links};
use crate::errors::{Error, Result};

pub(super) struct Pc {
    pub id: i64,
    pub name: String,
    pub zone: String,
    pub service: bool,
}

pub(super) fn pc(c: &Connection, id: i64) -> Result<Pc> {
    one(c, "SELECT id, name, zone, service FROM pcs WHERE id = ?1 AND removed_at IS NULL", [id], |r| {
        Ok(Pc { id: r.get(0)?, name: r.get(1)?, zone: r.get(2)?, service: r.get(3)? })
    })?
    .ok_or_else(|| Error::hall("PC_NOT_FOUND", "Компьютер не найден"))
}

/// Все компьютеры зала: их касается смена цен
pub(super) fn every(c: &Connection) -> Result<Vec<i64>> {
    all(c, "SELECT id FROM pcs WHERE removed_at IS NULL", [], |r| r.get(0))
}

/// Имя годится: не пустое и не занято другим компьютером
fn free_name<'a>(c: &Connection, name: &'a str, except: i64) -> Result<&'a str> {
    let name = trim(name);
    if name.is_empty() {
        return Err(Error::hall("VALIDATION", "Укажите название компьютера"));
    }
    match one(c, "SELECT 1 FROM pcs WHERE name = ?1 AND id <> ?2 AND removed_at IS NULL", (name, except), |_| Ok(()))? {
        Some(()) => Err(Error::hall("DUPLICATE", format!("Компьютер «{name}» уже есть"))),
        None => Ok(name),
    }
}

impl Hall {
    pub fn add_pc(&mut self, by: By, name: &str, zone: &str) -> Result<i64> {
        self.write(|c| {
            let name = free_name(c, name, 0)?;
            run(
                c,
                "INSERT INTO pcs (ext_id, name, zone, sort, created_at) VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(sort), 0) + 1 FROM pcs), ?4)",
                (new_ext_id(), name, trim(zone), by.now),
            )?;
            let id = c.last_insert_rowid();
            log(c, by, "pc.add", About { pc: Some(id), session: None }, &json!({ "name": name }))?;
            Ok((id, vec![]))
        })
    }

    pub fn rename_pc(&mut self, by: By, id: i64, name: &str, zone: Option<&str>) -> Result<()> {
        self.write(|c| {
            let pc = pc(c, id)?;
            let name = free_name(c, name, id)?;
            let zone = trim(zone.unwrap_or(&pc.zone));
            if zone != pc.zone && open_on(c, id)? {
                return Err(Error::hall("PC_BUSY", "Зону меняют, когда на компьютере нет сессии"));
            }
            run(c, "UPDATE pcs SET name = ?1, zone = ?2 WHERE id = ?3", (name, zone, id))?;
            if name != pc.name || zone != pc.zone {
                // Другая зона — другая цена часа
                log(c, by, "pc.rename", About { pc: Some(id), session: None }, &json!({ "was": pc.name, "name": name, "wasZone": pc.zone, "zone": zone }))?;
            }
            Ok(((), vec![id]))
        })
    }

    /// На обслуживании: гостя не посадить, на экране — пометка
    pub fn set_service(&mut self, by: By, id: i64, on: bool) -> Result<()> {
        self.write(|c| {
            pc(c, id)?;
            if on && open_on(c, id)? {
                return Err(Error::hall("PC_BUSY", "Сначала завершите сессию на этом компьютере"));
            }
            run(c, "UPDATE pcs SET service = ?1 WHERE id = ?2", (on, id))?;
            log(c, by, "pc.service", About { pc: Some(id), session: None }, &json!({ "on": on }))?;
            Ok(((), vec![id]))
        })
    }

    /// Убрать компьютер из зала: ключ перестаёт действовать, история сессий остаётся
    pub fn remove_pc(&mut self, by: By, id: i64) -> Result<()> {
        self.write(|c| {
            pc(c, id)?;
            if open_on(c, id)? {
                return Err(Error::hall("PC_BUSY", "Сначала завершите сессию на этом компьютере"));
            }
            if let Some(b) = bookings::next(c, id, by.now)? {
                return Err(Error::hall("PC_BOOKED", format!("На этот компьютер есть бронь на «{}» — сначала снимите её или перенесите", b.guest_name)));
            }
            run(c, "UPDATE pcs SET removed_at = ?1, key_hash = NULL, pair_code_hash = NULL WHERE id = ?2", (by.now, id))?;
            log(c, by, "pc.remove", About { pc: Some(id), session: None }, &json!({}))?;
            // Убран из зала — ждать его возвращения больше незачем
            links::back(c, by.now, id)?;
            Ok(((), vec![]))
        })
    }
}
