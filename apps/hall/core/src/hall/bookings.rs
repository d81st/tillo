//! Бронь компьютеров: «компьютер N, с такого-то часа по такой-то, для такого-то гостя». Денег бронь не двигает.

use std::collections::{BTreeSet, HashMap};

use rusqlite::{Connection, Params, Row};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::ids::{BookingId, GuestId, PcId};
use super::pcs::{Pc, every};
use super::rules::{load, save};
use super::{About, By, Hall, all, cut, log, new_ext_id, new_id, one, run, trim};
use crate::billing::{MINUTE, minute_of_day};
use crate::db::Tx;
use crate::errors::{Code, Error, Result};
use crate::words::words;

const MIN_LEN: i64 = 15 * MINUTE;
const MAX_LEN: i64 = 12 * 60 * MINUTE;
const MAX_AHEAD: i64 = 30 * 24 * 60 * MINUTE;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BookingRules {
    /// За сколько минут до начала компьютер показывает «Забронирован» и не пускает чужих
    pub hold_before_min: i64,
    /// Сколько минут после начала ждём гостя
    pub no_show_min: i64,
}

impl Default for BookingRules {
    fn default() -> Self {
        Self { hold_before_min: 30, no_show_min: 15 }
    }
}

words! {
    pub enum BookingStatus {
        Booked = "booked",
        Arrived = "arrived",
        Cancelled = "cancelled",
        NoShow = "noshow",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookingView {
    pub id: BookingId,
    pub ext_id: String,
    pub pc_id: PcId,
    pub pc_name: String,
    pub zone: String,
    pub guest_id: Option<GuestId>,
    pub guest_name: String,
    pub phone: String,
    pub from: i64,
    pub to: i64,
    pub status: BookingStatus,
    pub note: String,
    pub created_by: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewBooking {
    /// Названные компьютеры; пусто — любые свободные зоны, `count` штук
    #[serde(default)]
    pub pc_ids: Vec<PcId>,
    #[serde(default)]
    pub zone: String,
    #[serde(default)]
    pub count: usize,
    pub from: i64,
    pub to: i64,
    pub guest_id: Option<GuestId>,
    pub guest_name: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub note: String,
}

/// Кто садится за компьютер, который может держать бронь
#[derive(Debug, Clone, Copy, Default)]
pub(super) struct Comer {
    pub booking: Option<BookingId>,
    pub guest: Option<GuestId>,
    /// Кассир подтвердил: сажаем, несмотря на чужую бронь
    pub anyway: bool,
}

const SELECT: &str = "SELECT b.id, b.ext_id, b.pc_id, p.name, p.zone, b.guest_id, b.guest_name, b.phone, b.from_ms, b.to_ms, b.status, b.note, b.created_by
    FROM bookings b JOIN pcs p ON p.id = b.pc_id";

fn find(c: &Connection, tail: &str, p: impl Params) -> Result<Vec<BookingView>> {
    all(c, &format!("{SELECT} {tail}"), p, |r: &Row| {
        Ok(BookingView {
            id: r.get(0)?,
            ext_id: r.get(1)?,
            pc_id: r.get(2)?,
            pc_name: r.get(3)?,
            zone: r.get(4)?,
            guest_id: r.get(5)?,
            guest_name: r.get(6)?,
            phone: r.get(7)?,
            from: r.get(8)?,
            to: r.get(9)?,
            status: r.get(10)?,
            note: r.get(11)?,
            created_by: r.get(12)?,
        })
    })
}

fn first(c: &Connection, tail: &str, p: impl Params) -> Result<Option<BookingView>> {
    Ok(find(c, tail, p)?.into_iter().next())
}

fn booking(c: &Connection, id: BookingId) -> Result<BookingView> {
    first(c, "WHERE b.id = ?1", [id])?.ok_or_else(|| Error::hall(Code::NotFound, "Бронь не найдена"))
}

fn rules(c: &Connection) -> Result<BookingRules> {
    load(c, "bookingRules")
}

/// Другая бронь компьютера в этот отрезок
fn busy(c: &Connection, pc: PcId, from: i64, to: i64) -> Result<Option<BookingView>> {
    first(c, "WHERE b.pc_id = ?1 AND b.status = 'booked' AND b.from_ms < ?2 AND b.to_ms > ?3", (pc, to, from))
}

/// Бронь, которая держит компьютер сейчас: скоро начнётся или уже идёт, а гостя ещё ждут
pub(super) fn hold(c: &Connection, pc: PcId, now: i64) -> Result<Option<BookingView>> {
    let until = now + rules(c)?.hold_before_min * MINUTE;
    first(c, "WHERE b.pc_id = ?1 AND b.status = 'booked' AND b.from_ms <= ?2 AND b.to_ms > ?3 ORDER BY b.from_ms LIMIT 1", (pc, until, now))
}

/// Все ещё не закончившиеся брони по времени начала. Плюс у `from_ms` — чтобы читались только ожидающие, а не вся история
/// по порядку
pub(super) fn upcoming(c: &Connection, now: i64) -> Result<Vec<BookingView>> {
    find(c, "WHERE b.status = 'booked' AND b.to_ms > ?1 ORDER BY +b.from_ms, b.id", [now])
}

/// Ближайшая бронь компьютера
pub(super) fn next(c: &Connection, pc: PcId, now: i64) -> Result<Option<BookingView>> {
    first(c, "WHERE b.pc_id = ?1 AND b.status = 'booked' AND b.to_ms > ?2 ORDER BY b.from_ms LIMIT 1", (pc, now))
}

/// «20:00» по часам клуба
fn hhmm(ms: i64, tz: i64) -> String {
    let m = minute_of_day(ms, tz);
    format!("{:02}:{:02}", m / 60, m % 60)
}

/// Чужого гостя на забронированный компьютер не посадить. Своя бронь (по номеру или тот же аккаунт) возвращается —
/// её закроет [`arrive`]
pub(super) fn check(c: &Connection, pc: &Pc, who: Comer, now: i64, tz: i64) -> Result<Option<BookingId>> {
    let Some(h) = hold(c, pc.id, now)? else {
        // Гость пришёл раньше, чем бронь начала держать компьютер
        return who.booking.map(|id| Ok((booking(c, id)?.pc_id == pc.id).then_some(id))).transpose().map(Option::flatten);
    };
    if who.booking == Some(h.id) || (who.guest.is_some() && who.guest == h.guest_id) {
        return Ok(Some(h.id));
    }
    if who.anyway {
        return Ok(None);
    }
    Err(Error::hall(Code::Reserved, format!("«{}» забронирован с {} на «{}»", pc.name, hhmm(h.from, tz), h.guest_name)))
}

/// Гость пришёл: бронь закрывается, дальше — обычная сессия
pub(super) fn arrive(c: &Tx, id: BookingId, now: i64) -> Result<()> {
    run(c, "UPDATE bookings SET status = 'arrived', closed_at = ?1 WHERE id = ?2 AND status = 'booked'", (now, id))?;
    Ok(())
}

/// Гость не пришёл. За компьютером ещё играет другой — виноват не гость: ждём, пока освободится, и столько же минут после.
/// Время брони вышло — снимается в любом случае
fn expire(c: &Tx, now: i64) -> Result<Vec<PcId>> {
    let limit = now - rules(c)?.no_show_min * MINUTE;
    let due: Vec<(BookingId, PcId)> = all(
        c,
        "SELECT id, pc_id FROM bookings b WHERE status = 'booked' AND from_ms <= ?1 AND (to_ms <= ?2 OR NOT EXISTS (
           SELECT 1 FROM sessions s WHERE s.pc_id = b.pc_id AND (s.status IN ('starting', 'active', 'paused') OR (s.status = 'done' AND s.ended_at > ?1))))",
        (limit, now),
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut pcs = Vec::new();
    for (id, pc) in due {
        run(c, "UPDATE bookings SET status = 'noshow', closed_at = ?1 WHERE id = ?2", (now, id))?;
        if !pcs.contains(&pc) {
            pcs.push(pc);
        }
    }
    Ok(pcs)
}

/// Компьютеры, на которые встанет бронь
fn choose(c: &Connection, i: &NewBooking, tz: i64) -> Result<Vec<PcId>> {
    if i.pc_ids.is_empty() {
        return choose_in_zone(c, i);
    }
    let mut pcs: Vec<(PcId, String)> = Vec::new();
    for id in &i.pc_ids {
        if pcs.iter().any(|p| p.0 == *id) {
            continue;
        }
        let name = one(c, "SELECT name FROM pcs WHERE id = ?1 AND removed_at IS NULL", [id], |r| r.get(0))?;
        pcs.push((*id, name.ok_or_else(|| Error::hall(Code::NotFound, "Компьютер не найден"))?));
    }
    for (id, name) in &pcs {
        if let Some(b) = busy(c, *id, i.from, i.to)? {
            return Err(Error::hall(Code::Booked, format!("«{name}» уже забронирован {}–{} на «{}»", hhmm(b.from, tz), hhmm(b.to, tz), b.guest_name)));
        }
    }
    Ok(pcs.into_iter().map(|p| p.0).collect())
}

fn choose_in_zone(c: &Connection, i: &NewBooking) -> Result<Vec<PcId>> {
    if !(1..=40).contains(&i.count) {
        return Err(Error::hall(Code::Validation, "Сколько компьютеров — от 1 до 40"));
    }
    let ids: Vec<PcId> = all(c, "SELECT id FROM pcs WHERE removed_at IS NULL AND zone = ?1 AND service = 0 ORDER BY sort, id", [&i.zone], |r| r.get(0))?;
    let mut free = Vec::new();
    for id in ids {
        if free.len() < i.count && busy(c, id, i.from, i.to)?.is_none() {
            free.push(id);
        }
    }
    if free.len() < i.count {
        let zone = if i.zone.is_empty() { "без зоны" } else { &i.zone };
        return Err(Error::hall(Code::NoPcs, format!("В зоне «{zone}» на это время свободно {} из {} нужных компьютеров", free.len(), i.count)));
    }
    Ok(free)
}

impl Hall {
    pub fn set_booking_rules(&mut self, by: By, r: BookingRules) -> Result<BookingRules> {
        self.write(|c| {
            if ![r.hold_before_min, r.no_show_min].iter().all(|v| (0..=240).contains(v)) {
                return Err(Error::hall(Code::Validation, "Минуты — целое число от 0 до 240"));
            }
            save(c, "bookingRules", &json!(r))?;
            log(c, by, "booking.rules", About::default(), &json!(r))?;
            Ok((r, every(c)?))
        })
    }

    /// Забронировать: на все нужные компьютеры или ни на один
    pub fn book(&mut self, by: By, i: &NewBooking) -> Result<Vec<BookingView>> {
        let tz = self.tz;
        self.write(|c| {
            let invalid = |text: &str| Err(Error::hall(Code::Validation, text));
            if i.from < by.now - 5 * MINUTE {
                return invalid("Начало брони уже прошло");
            }
            if i.from > by.now + MAX_AHEAD {
                return invalid("Бронь — не дальше чем на 30 дней вперёд");
            }
            if i.to - i.from < MIN_LEN {
                return invalid("Бронь — не короче 15 минут");
            }
            if i.to - i.from > MAX_LEN {
                return invalid("Бронь — не длиннее 12 часов");
            }
            let name = cut(trim(&i.guest_name), 80);
            if name.is_empty() {
                return invalid("Укажите, на кого бронь");
            }
            let phone: String = i.phone.chars().filter(|x| x.is_ascii_digit() || *x == '+').take(20).collect();
            let mut made = Vec::new();
            for pc in choose(c, i, tz)? {
                run(
                    c,
                    "INSERT INTO bookings (ext_id, pc_id, guest_id, guest_name, phone, from_ms, to_ms, note, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                    (new_ext_id(), pc, i.guest_id, &name, &phone, i.from, i.to, cut(trim(&i.note), 200), by.operator, by.now),
                )?;
                made.push(booking(c, new_id(c))?);
            }
            let names: Vec<&str> = made.iter().map(|b| b.pc_name.as_str()).collect();
            log(c, by, "booking.add", About::default(), &json!({ "guest": i.guest_name, "pcs": names, "from": i.from, "to": i.to }))?;
            let pcs = made.iter().map(|b| b.pc_id).collect();
            Ok((made, pcs))
        })
    }

    /// Гость отказался; пришедшая бронь не снимается
    pub fn cancel_booking(&mut self, by: By, id: BookingId) -> Result<BookingView> {
        self.write(|c| {
            if booking(c, id)?.status != BookingStatus::Booked {
                return Err(Error::hall(Code::BookingClosed, "Бронь уже закрыта"));
            }
            run(c, "UPDATE bookings SET status = 'cancelled', closed_at = ?1 WHERE id = ?2", (by.now, id))?;
            let b = booking(c, id)?;
            log(c, by, "booking.cancel", About::default(), &json!({ "guest": b.guest_name, "pc": b.pc_name }))?;
            let pc = b.pc_id;
            Ok((b, vec![pc]))
        })
    }

    /// Брони, пересекающиеся с отрезком; снятые и неявки — тоже: в календаре они приглушены
    pub fn bookings(&self, from: i64, to: i64) -> Result<Vec<BookingView>> {
        find(self.read(), "WHERE b.from_ms < ?1 AND b.to_ms > ?2 ORDER BY p.sort, p.id, b.from_ms", (to, from))
    }

    /// Что держит компьютер и что на нём ближайшее
    pub fn booking_of(&self, pc: PcId, now: i64) -> Result<(Option<BookingView>, Option<BookingView>)> {
        Ok((hold(self.read(), pc, now)?, next(self.read(), pc, now)?))
    }

    /// Раз в секунду: снять неявки и обновить экраны, где бронь начала или перестала держать компьютер
    pub(super) fn tick_bookings(&mut self, now: i64) -> Result<()> {
        let was = self.shown.clone();
        self.shown = self.write(|c| {
            let expired = expire(c, now)?;
            for pc in &expired {
                log(c, By { now, operator: "" }, "booking.noshow", About { pc: Some(*pc), session: None }, &json!({}))?;
            }
            // Брони, которые скоро начнутся или идут
            let soon = now + rules(c)?.hold_before_min * MINUTE + 2 * 60 * MINUTE;
            let near: Vec<PcId> =
                all(c, "SELECT DISTINCT pc_id FROM bookings WHERE status = 'booked' AND from_ms <= ?1 AND to_ms > ?2", (soon, now), |r| r.get(0))?;
            let watch: BTreeSet<PcId> = near.into_iter().chain(was.keys().copied()).chain(expired.iter().copied()).collect();
            let (mut shown, mut changed) = (HashMap::new(), expired);
            for pc in watch {
                let h = hold(c, pc, now)?.map(|b| b.id);
                if was.get(&pc).copied() != h {
                    changed.push(pc);
                }
                if let Some(id) = h {
                    shown.insert(pc, id);
                }
            }
            // Экрана убранного из зала компьютера больше нет
            let here = every(c)?;
            changed.retain(|pc| here.contains(pc));
            Ok((shown, changed))
        })?;
        Ok(())
    }
}
