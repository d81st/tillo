//! Тарифы, пакеты и сколько стоит покупка.

use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::ids::{GuestId, PackageId};
use super::pcs::every;
use super::rules::{discount_for, discount_rules};
use super::sessions::Mode;
use super::{About, By, Hall, all, log, new_id, one, run, trim};
use crate::billing::{Band, DAY_MINUTES, PackageLength, Tariff, normalize_days, on_sale, round_up_percent};
use crate::db::Tx;
use crate::errors::{Code, Error, Result};

/// Сессия и пакет — не длиннее трёх суток
pub(super) const MAX_MINUTES: i64 = 3 * DAY_MINUTES;

/// Что покупает гость: время, сумму или пакет
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Buy {
    Time { minutes: i64 },
    Amount { amount: i64 },
    Package { package_id: PackageId },
}

impl Buy {
    pub(super) fn mode(self) -> Mode {
        match self {
            Self::Time { .. } => Mode::Time,
            Self::Amount { .. } => Mode::Amount,
            Self::Package { .. } => Mode::Package,
        }
    }
}

/// Покупка, переведённая в минуты и деньги
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Block {
    pub minutes: i64,
    pub amount: i64,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPackage {
    pub name: String,
    pub zone: String,
    pub minutes: Option<i64>,
    pub until_minute: Option<i64>,
    pub price: i64,
    pub sale_from: Option<i64>,
    pub sale_to: Option<i64>,
}

/// Пакет из прайса сайта: `key` — его номер на сайте
#[derive(Debug, Clone, Deserialize)]
pub struct SitePackage {
    pub key: String,
    #[serde(flatten)]
    pub package: NewPackage,
}

fn tariff_row(r: &Row) -> rusqlite::Result<(String, i64, String)> {
    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
}

const PACKAGES: &str = "SELECT name, zone, minutes, until_minute, price, sale_from, sale_to FROM packages WHERE active = 1";

pub(super) fn package_row(r: &Row) -> rusqlite::Result<NewPackage> {
    Ok(NewPackage { name: r.get(0)?, zone: r.get(1)?, minutes: r.get(2)?, until_minute: r.get(3)?, price: r.get(4)?, sale_from: r.get(5)?, sale_to: r.get(6)? })
}

/// Пакеты в продаже
pub(super) fn packages(c: &Connection) -> Result<Vec<NewPackage>> {
    all(c, &format!("{PACKAGES} ORDER BY id"), [], package_row)
}

/// Тариф зоны (своего нет — общий) со скидкой гостя
pub(super) fn tariff_for(c: &Connection, zone: &str, guest: Option<GuestId>) -> Result<Tariff> {
    let sql = "SELECT zone, hourly_rate, bands FROM tariffs WHERE zone = ?1";
    let found = match one(c, sql, [zone], tariff_row)? {
        Some(t) => Some(t),
        None => one(c, sql, [""], tariff_row)?,
    };
    let Some((zone, hourly_rate, bands)) = found else {
        return Err(Error::hall(Code::NoTariff, if zone.is_empty() { "Не задан тариф".to_owned() } else { format!("Для зоны «{zone}» не задан тариф") }));
    };
    Ok(Tariff {
        zone,
        hourly_rate,
        bands: serde_json::from_str(&bands).map_err(|_| Error::hall(Code::Broken, "Тариф в базе испорчен"))?,
        discount_pct: discount_for(c, guest)?,
    })
}

/// Сколько минут и денег в покупке, если время пойдёт с момента `from`: старт — сейчас, продление — с конца купленного
pub(super) fn quote(c: &Connection, zone: &str, guest: Option<GuestId>, buy: Buy, from: i64, now: i64, tz: i64) -> Result<Block> {
    let tariff = tariff_for(c, zone, guest)?;
    match buy {
        Buy::Time { minutes } => {
            if !(1..=MAX_MINUTES).contains(&minutes) {
                return Err(Error::hall(Code::Validation, "Время — от 1 минуты до 3 суток"));
            }
            Ok(Block { minutes, amount: tariff.price_for_minutes(from, minutes, tz), title: String::new() })
        }
        Buy::Amount { amount } => {
            if amount < 1 {
                return Err(Error::hall(Code::Validation, "Укажите сумму"));
            }
            match tariff.minutes_for_amount(from, amount, tz, MAX_MINUTES) {
                0 => Err(Error::hall(Code::TooLittle, "На эту сумму не хватает и на минуту")),
                minutes => Ok(Block { minutes, amount, title: String::new() }),
            }
        }
        Buy::Package { package_id } => {
            let p = one(c, &format!("{PACKAGES} AND id = ?1"), [package_id], package_row)?.ok_or_else(|| Error::hall(Code::NotFound, "Пакет не найден"))?;
            if !p.zone.is_empty() && p.zone != zone {
                return Err(Error::hall(Code::WrongZone, format!("Пакет «{}» — для зоны «{}»", p.name, p.zone)));
            }
            if !on_sale(p.sale_from.zip(p.sale_to), now, tz) {
                return Err(Error::hall(Code::NotOnSale, format!("Пакет «{}» сейчас не продаётся", p.name)));
            }
            let length = p.until_minute.map_or(PackageLength::Minutes(p.minutes.unwrap_or(0)), PackageLength::Until);
            // Скидка на пакеты — только если клуб так решил
            let discount = if discount_rules(c)?.packages { discount_for(c, guest)? } else { 0 };
            let amount = if discount > 0 { round_up_percent(p.price, 100 - discount) } else { p.price };
            Ok(Block { minutes: length.minutes(from, tz), amount, title: p.name })
        }
    }
}

fn save_tariff(c: &Tx, zone: &str, hourly_rate: i64, bands: &[Band]) -> Result<()> {
    if hourly_rate < 0 {
        return Err(Error::hall(Code::Validation, "Цена часа — целое число сумов"));
    }
    let day = 0..=DAY_MINUTES;
    if !bands.iter().all(|b| day.contains(&b.from) && day.contains(&b.to) && b.hourly_rate >= 0 && b.from != b.to) {
        return Err(Error::hall(Code::Validation, "Промежуток тарифа задан неверно"));
    }
    if bands.iter().flat_map(|b| &b.days).any(|d| *d > 6) {
        return Err(Error::hall(Code::Validation, "Дни недели в тарифе заданы неверно"));
    }
    let bands: Vec<Band> = bands.iter().map(|b| Band { days: normalize_days(&b.days), ..b.clone() }).collect();
    run(
        c,
        "INSERT INTO tariffs (zone, hourly_rate, bands) VALUES (?1, ?2, ?3)
         ON CONFLICT (zone) DO UPDATE SET hourly_rate = excluded.hourly_rate, bands = excluded.bands",
        (trim(zone), hourly_rate, json!(bands).to_string()),
    )?;
    Ok(())
}

fn save_package(c: &Tx, id: Option<PackageId>, p: &NewPackage) -> Result<PackageId> {
    let name = trim(&p.name);
    if name.is_empty() {
        return Err(Error::hall(Code::Validation, "Укажите название пакета"));
    }
    if p.minutes.is_none() == p.until_minute.is_none() {
        return Err(Error::hall(Code::Validation, "У пакета задаётся либо длительность, либо время окончания"));
    }
    if p.minutes.is_some_and(|m| !(1..=MAX_MINUTES).contains(&m)) {
        return Err(Error::hall(Code::Validation, "Длительность пакета — от 1 минуты до 3 суток"));
    }
    let zone = trim(&p.zone);
    let Some(id) = id else {
        run(
            c,
            "INSERT INTO packages (name, zone, minutes, until_minute, price, sale_from, sale_to) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            (name, zone, p.minutes, p.until_minute, p.price, p.sale_from, p.sale_to),
        )?;
        return Ok(new_id(c));
    };
    let n = run(
        c,
        "UPDATE packages SET name = ?1, zone = ?2, minutes = ?3, until_minute = ?4, price = ?5, sale_from = ?6, sale_to = ?7 WHERE id = ?8 AND active = 1",
        (name, zone, p.minutes, p.until_minute, p.price, p.sale_from, p.sale_to, id),
    )?;
    if n == 0 { Err(Error::hall(Code::NotFound, "Пакет не найден")) } else { Ok(id) }
}

impl Hall {
    /// Цена зоны; зона '' — общая, для зон без своей. Прежняя цена остаётся в журнале
    pub fn set_tariff(&mut self, by: By, zone: &str, hourly_rate: i64, bands: &[Band]) -> Result<()> {
        self.write(|c| {
            let zone = trim(zone);
            let row = || one(c, "SELECT zone, hourly_rate, bands FROM tariffs WHERE zone = ?1", [zone], tariff_row);
            let was = row()?;
            save_tariff(c, zone, hourly_rate, bands)?;
            let bands = row()?.map(|t| t.2) != Some(was.as_ref().map_or("[]", |t| &t.2).to_owned());
            log(c, by, "prices.tariff", About::default(), &json!({ "zone": zone, "was": was.map(|t| t.1), "now": hourly_rate, "bands": bands }))?;
            Ok(((), every(c)?))
        })
    }

    /// Убрать тариф зоны: дальше она считается по общему
    pub fn remove_tariff(&mut self, by: By, zone: &str) -> Result<()> {
        self.write(|c| {
            let zone = trim(zone);
            if zone.is_empty() {
                return Err(Error::hall(Code::Validation, "Общий тариф не удаляется — измените его цену"));
            }
            let Some(was) = one(c, "DELETE FROM tariffs WHERE zone = ?1 RETURNING hourly_rate", [zone], |r| r.get::<_, i64>(0))? else {
                return Ok(((), vec![]));
            };
            log(c, by, "prices.tariff_remove", About::default(), &json!({ "zone": zone, "was": was }))?;
            Ok(((), every(c)?))
        })
    }

    /// Новый пакет (`id` пуст) или правка действующего
    pub fn save_package(&mut self, by: By, id: Option<PackageId>, p: &NewPackage) -> Result<PackageId> {
        self.write(|c| {
            let was: Option<i64> = one(c, "SELECT price FROM packages WHERE id = ?1", [id], |r| r.get(0))?;
            let id = save_package(c, id, p)?;
            log(c, by, "prices.package", About::default(), &json!({ "name": trim(&p.name), "was": was, "now": p.price }))?;
            Ok((id, every(c)?))
        })
    }

    /// Пакет убирают из продажи; в уже проданных сессиях он остаётся
    pub fn remove_package(&mut self, by: By, id: PackageId) -> Result<()> {
        self.write(|c| {
            let sql = "UPDATE packages SET active = 0 WHERE id = ?1 AND active = 1 RETURNING name, price";
            let Some((name, was)) = one(c, sql, [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? else {
                return Ok(((), vec![]));
            };
            log(c, by, "prices.package_remove", About::default(), &json!({ "name": name, "was": was }))?;
            Ok(((), every(c)?))
        })
    }

    /// Прайс с сайта целиком: тарифы заменяются, пакеты узнаются по номеру на сайте, остальные уходят из продажи.
    /// Ошибка в любом месте — действующие цены не тронуты
    pub fn apply_site_prices(&mut self, now: i64, tariffs: &[Tariff], packages: &[SitePackage]) -> Result<()> {
        self.write(|c| {
            run(c, "DELETE FROM tariffs", [])?;
            for t in tariffs {
                save_tariff(c, &t.zone, t.hourly_rate, &t.bands)?;
            }
            let was: Vec<PackageId> = all(c, "SELECT id FROM packages WHERE active = 1", [], |r| r.get(0))?;
            let mut keep = Vec::new();
            for p in packages {
                let found: Option<PackageId> = one(c, "SELECT id FROM packages WHERE cloud_key = ?1", [&p.key], |r| r.get(0))?;
                if let Some(id) = found {
                    run(c, "UPDATE packages SET active = 1 WHERE id = ?1", [id])?;
                }
                let id = save_package(c, found, &p.package)?;
                run(c, "UPDATE packages SET cloud_key = ?1 WHERE id = ?2", (&p.key, id))?;
                keep.push(id);
            }
            for id in was.iter().filter(|id| !keep.contains(id)) {
                run(c, "UPDATE packages SET active = 0 WHERE id = ?1", [id])?;
            }
            run(c, "INSERT INTO settings (key, value) VALUES ('pricesFromSite', '1') ON CONFLICT (key) DO UPDATE SET value = '1'", [])?;
            log(c, By { now, operator: "" }, "prices.site", About::default(), &json!({ "tariffs": tariffs.len(), "packages": packages.len() }))?;
            Ok(((), every(c)?))
        })
    }

    pub fn quote(&self, zone: &str, guest: Option<GuestId>, buy: Buy, now: i64) -> Result<Block> {
        quote(self.read(), zone, guest, buy, now, now, self.tz)
    }
}
