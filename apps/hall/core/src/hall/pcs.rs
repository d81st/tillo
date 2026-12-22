//! Компьютеры зала: завести, переименовать, поставить на обслуживание, убрать. Подключение — в [`super::pairing`].

use rusqlite::Connection;
use serde::Serialize;
use serde_json::json;

use super::ids::PcId;
use super::pairing::{PairCode, new_code};
use super::sessions::open_on;
use super::{About, By, Hall, all, log, new_ext_id, new_id, one, run, trim};
use super::{bookings, links};
use crate::db::Tx;
use crate::errors::{Code, Error, Result};

pub(super) struct Pc {
    pub id: PcId,
    pub name: String,
    pub zone: String,
    pub service: bool,
}

pub(super) fn pc(c: &Connection, id: PcId) -> Result<Pc> {
    one(c, "SELECT id, name, zone, service FROM pcs WHERE id = ?1 AND removed_at IS NULL", [id], |r| {
        Ok(Pc { id: r.get(0)?, name: r.get(1)?, zone: r.get(2)?, service: r.get(3)? })
    })?
    .ok_or_else(|| Error::hall(Code::PcNotFound, "Компьютер не найден"))
}

/// Все компьютеры зала: их касается смена цен
pub(super) fn every(c: &Connection) -> Result<Vec<PcId>> {
    all(c, "SELECT id FROM pcs WHERE removed_at IS NULL", [], |r| r.get(0))
}

/// Имя годится: не пустое и не занято другим компьютером
fn free_name<'a>(c: &Connection, name: &'a str, except: Option<PcId>) -> Result<&'a str> {
    let name = trim(name);
    if name.is_empty() {
        return Err(Error::hall(Code::Validation, "Укажите название компьютера"));
    }
    match one(c, "SELECT 1 FROM pcs WHERE name = ?1 AND id IS NOT ?2 AND removed_at IS NULL", (name, except), |_| Ok(()))? {
        Some(()) => Err(Error::hall(Code::Duplicate, format!("Компьютер «{name}» уже есть"))),
        None => Ok(name),
    }
}

/// «aa-bb-cc-dd-ee-ff», «aabbccddeeff» → «AA:BB:CC:DD:EE:FF»
pub(super) fn normalize_mac(s: &str) -> Option<String> {
    let mut left = trim(s).as_bytes();
    let mut pairs = Vec::with_capacity(6);
    while let [a, b, rest @ ..] = left {
        if !a.is_ascii_hexdigit() || !b.is_ascii_hexdigit() {
            return None;
        }
        pairs.push(format!("{}{}", char::from(a.to_ascii_uppercase()), char::from(b.to_ascii_uppercase())));
        left = match rest {
            [b':' | b'-', rest @ ..] if pairs.len() < 6 => rest,
            _ => rest,
        };
    }
    (left.is_empty() && pairs.len() == 6).then(|| pairs.join(":"))
}

/// Сетевой адрес из ввода: пусто — «не указан»
fn check_mac(input: &str) -> Result<String> {
    if trim(input).is_empty() {
        return Ok(String::new());
    }
    normalize_mac(input).ok_or_else(|| Error::hall(Code::Validation, "Сетевой адрес (MAC) — 12 знаков 0–9, A–F, например AA:BB:CC:DD:EE:FF"))
}

/// Новый компьютер внутри записи
pub(super) fn insert(c: &Tx, by: By, name: &str, zone: &str, mac: &str, room: Option<i64>) -> Result<PcId> {
    let mac = check_mac(mac)?;
    let name = free_name(c, name, None)?;
    if let Some(room) = room {
        let have: i64 = one(c, "SELECT COUNT(*) FROM pcs WHERE removed_at IS NULL", [], |r| r.get(0))?.unwrap_or(0);
        if have >= room {
            return Err(Error::hall(Code::LicensePcs, format!("По лицензии можно подключить компьютеров: {room}. Больше — после расширения лицензии.")));
        }
    }
    run(
        c,
        "INSERT INTO pcs (ext_id, name, zone, sort, created_at, mac) VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(sort), 0) + 1 FROM pcs), ?4, ?5)",
        (new_ext_id(), name, trim(zone), by.now, mac),
    )?;
    let id = new_id(c);
    log(c, by, "pc.add", About { pc: Some(id), session: None }, &json!({ "name": name }))?;
    Ok(id)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AddedPc {
    pub id: PcId,
    #[serde(flatten)]
    pub pair: PairCode,
}

impl Hall {
    /// Новый компьютер и код, который вводят на нём при первом запуске программы
    pub fn add_pc(&mut self, by: By, name: &str, zone: &str, mac: &str) -> Result<AddedPc> {
        let room = self.license.room(by.now);
        self.write(|c| {
            let id = insert(c, by, name, zone, mac, room)?;
            Ok((AddedPc { id, pair: new_code(c, by.now, id)? }, vec![]))
        })
    }

    /// `zone` и `mac` пусты — оставить как было
    pub fn rename_pc(&mut self, by: By, id: PcId, name: &str, zone: Option<&str>, mac: Option<&str>) -> Result<()> {
        self.write(|c| {
            let pc = pc(c, id)?;
            let name = free_name(c, name, Some(id))?;
            let zone = trim(zone.unwrap_or(&pc.zone));
            if zone != pc.zone && open_on(c, id)? {
                return Err(Error::hall(Code::PcBusy, "Зону меняют, когда на компьютере нет сессии"));
            }
            let mac = mac.map(check_mac).transpose()?;
            run(c, "UPDATE pcs SET name = ?1, zone = ?2, mac = COALESCE(?3, mac) WHERE id = ?4", (name, zone, mac, id))?;
            if name != pc.name || zone != pc.zone {
                // Другая зона — другая цена часа
                log(c, by, "pc.rename", About { pc: Some(id), session: None }, &json!({ "was": pc.name, "name": name, "wasZone": pc.zone, "zone": zone }))?;
            }
            Ok(((), vec![id]))
        })
    }

    /// На обслуживании: гостя не посадить, на экране — пометка
    pub fn set_service(&mut self, by: By, id: PcId, on: bool) -> Result<()> {
        self.write(|c| {
            pc(c, id)?;
            if on && open_on(c, id)? {
                return Err(Error::hall(Code::PcBusy, "Сначала завершите сессию на этом компьютере"));
            }
            run(c, "UPDATE pcs SET service = ?1 WHERE id = ?2", (on, id))?;
            log(c, by, "pc.service", About { pc: Some(id), session: None }, &json!({ "on": on }))?;
            Ok(((), vec![id]))
        })
    }

    /// Убрать компьютер из зала: ключ перестаёт действовать, история сессий остаётся
    pub fn remove_pc(&mut self, by: By, id: PcId) -> Result<()> {
        self.write(|c| {
            pc(c, id)?;
            if open_on(c, id)? {
                return Err(Error::hall(Code::PcBusy, "Сначала завершите сессию на этом компьютере"));
            }
            if let Some(b) = bookings::next(c, id, by.now)? {
                return Err(Error::hall(Code::PcBooked, format!("На этот компьютер есть бронь на «{}» — сначала снимите её или перенесите", b.guest_name)));
            }
            run(c, "UPDATE pcs SET removed_at = ?1, key_hash = NULL, pair_code_hash = NULL WHERE id = ?2", (by.now, id))?;
            log(c, by, "pc.remove", About { pc: Some(id), session: None }, &json!({}))?;
            // Убран из зала — ждать его возвращения больше незачем
            links::back(c, by.now, id)?;
            Ok(((), vec![]))
        })
    }
}
