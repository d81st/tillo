//! Что должно быть на экране компьютера. Касса шлёт не команды, а состояние целиком ([`PcState`]): компьютер сам
//! приводит себя к нему, поэтому потерянное сообщение ничего не ломает.
//!
//! Общее для всего зала (название, игры, правила, цены зон) читается один раз на все экраны, а не по разу на каждый.

use std::collections::{BTreeSet, HashMap};

use rusqlite::Connection;
use serde::Serialize;

use super::bookings::hold;
use super::brand::look;
use super::games::{ListedGame, games};
use super::ids::PcId;
use super::money::grouped;
use super::prices::{NewPackage, packages, tariff_for};
use super::rules::{GuestRules, guest_rules};
use super::sessions::{Session, SessionStatus};
use super::settings::{AppsControl, cleanup, exit_pin, flag};
use super::{Hall, all, one};
use crate::billing::{days_label, on_sale};
use crate::errors::Result;
use crate::protocol::{BrandLook, CallState, Cleanup, ExitPin, PcState, PriceLine, Reservation, SessionState, Spent};

const MAX_LINES: usize = 8;

/// Наигранное без лимита: та же сумма, что кассир увидит при завершении
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpentNow {
    pub pc_id: PcId,
    pub session_id: String,
    pub minutes: i64,
    pub sum: i64,
}

/// Сам компьютер
struct Place {
    id: PcId,
    name: String,
    zone: String,
    service: bool,
    call: CallState,
    version: String,
}

fn place(c: &Connection, id: PcId) -> Result<Option<Place>> {
    one(c, "SELECT name, zone, service, call_at IS NOT NULL, call_ack_at IS NOT NULL, version FROM pcs WHERE id = ?1 AND removed_at IS NULL", [id], |r| {
        let call = match (r.get(3)?, r.get(4)?) {
            (true, _) => CallState::Wait,
            (false, true) => CallState::Coming,
            (false, false) => CallState::None,
        };
        Ok(Place { id, name: r.get(0)?, zone: r.get(1)?, service: r.get(2)?, call, version: r.get(5)? })
    })
}

/// Одинаковое для всех экранов
struct Common {
    club: String,
    brand: Option<BrandLook>,
    exit_pin: Option<ExitPin>,
    cleanup: Cleanup,
    screenshots: bool,
    apps: AppsControl,
    rules: GuestRules,
    games: Vec<ListedGame>,
    packages: Vec<NewPackage>,
}

impl Common {
    fn read(c: &Connection) -> Result<Self> {
        Ok(Self {
            club: club_name(c)?,
            brand: look(c)?,
            exit_pin: exit_pin(c)?,
            cleanup: cleanup(c)?,
            screenshots: flag(c, "screenshots")?.as_deref() == Some("1"),
            apps: super::rules::load(c, "appsControl")?,
            rules: guest_rules(c)?,
            games: games(c)?,
            packages: packages(c)?,
        })
    }
}

pub(super) fn club_name(c: &Connection) -> Result<String> {
    Ok(flag(c, "clubName")?.unwrap_or_else(|| "Tillo".to_owned()))
}

fn money(n: i64) -> String {
    format!("{} сум", grouped(n, ' '))
}

fn hhmm(m: i64) -> String {
    format!("{:02}:{:02}", m / 60 % 24, m % 60)
}

/// Цены зоны для экрана блокировки: час, часы с другой ценой, пакеты, которые можно купить сейчас. Цен нет — пусто
fn price_lines(c: &Connection, zone: &str, packages: &[NewPackage], now: i64, tz: i64) -> Vec<PriceLine> {
    let Ok(t) = tariff_for(c, zone, None) else { return Vec::new() };
    let hour = PriceLine { title: "1 час".to_owned(), price: money(t.hourly_rate) };
    let bands = t.bands.iter().map(|b| {
        let days = days_label(&b.days);
        let space = if days.is_empty() { "" } else { " " };
        PriceLine { title: format!("{days}{space}{}–{}", hhmm(b.from), hhmm(b.to)), price: format!("{}/час", money(b.hourly_rate)) }
    });
    let sold = packages.iter().filter(|p| (p.zone.is_empty() || p.zone == zone) && on_sale(p.sale_from.zip(p.sale_to), now, tz));
    let packs = sold.map(|p| PriceLine { title: p.name.clone(), price: money(p.price) });
    std::iter::once(hour).chain(bands).chain(packs).take(MAX_LINES).collect()
}

fn spent(c: &Connection, s: &Session, now: i64, tz: i64) -> Result<Spent> {
    let done = s.settle(c, now, tz)?;
    Ok(Spent { minutes: done.played, sum: done.charge })
}

impl Hall {
    /// Экраны этих компьютеров. Убранных из зала в ответе нет
    pub fn screens(&self, now: i64, pcs: &BTreeSet<PcId>) -> Result<Vec<(PcId, PcState)>> {
        if pcs.is_empty() {
            return Ok(Vec::new());
        }
        let c = self.read();
        let common = Common::read(c)?;
        let mut prices: HashMap<String, Vec<PriceLine>> = HashMap::new();
        let mut out = Vec::with_capacity(pcs.len());
        for &id in pcs {
            let Some(pc) = place(c, id)? else { continue };
            let lines = prices.entry(pc.zone.clone()).or_insert_with(|| price_lines(c, &pc.zone, &common.packages, now, self.tz)).clone();
            out.push((id, self.screen(c, &common, pc, lines, now)?));
        }
        Ok(out)
    }

    fn screen(&self, c: &Connection, common: &Common, pc: Place, prices: Vec<PriceLine>, now: i64) -> Result<PcState> {
        let id = pc.id;
        // Начатый старт — уже открытый экран: именно это компьютер и должен подтвердить
        let s = one(c, "SELECT * FROM sessions WHERE pc_id = ?1 AND status IN ('starting', 'active', 'paused')", [id], Session::from_row)?;
        let paused = s.as_ref().is_some_and(|s| s.status == SessionStatus::Paused);
        let reservation = if s.is_some() { None } else { hold(c, id, now)?.map(|b| Reservation { guest: b.guest_name, from: b.from, to: b.to }) };
        let session = match &s {
            None => None,
            Some(s) => Some(SessionState {
                id: s.ext_id.clone(),
                guest: s.guest_name.clone(),
                ends_at: s.ends_at.filter(|_| !paused),
                paused,
                remaining_ms: s.ends_at.zip(s.paused_at).filter(|_| paused).map(|(end, at)| (end - at).max(0)),
                account: s.guest_id.is_some(),
                spent: if s.ends_at.is_none() { Some(spent(c, s, now, self.tz)?) } else { None },
            }),
        };
        Ok(PcState {
            club: common.club.clone(),
            muted: s.as_ref().is_some_and(|s| self.muted.get(&id) == Some(&s.ext_id)),
            games: common.games.iter().filter(|g| g.zones.is_empty() || g.zones.contains(&pc.zone)).map(|g| g.game.clone()).collect(),
            pc_name: pc.name,
            zone: pc.zone,
            locked: s.is_none() || paused,
            service: pc.service,
            session,
            exit_pin: common.exit_pin.clone(),
            cleanup: common.cleanup,
            screenshots: common.screenshots,
            allow_only: common.apps.allow_only,
            allowed_apps: common.apps.allowed_apps.clone(),
            prices,
            tz_offset_min: self.tz,
            update: self.release.clone().filter(|r| r.version != pc.version),
            reservation,
            call: pc.call,
            brand: common.brand.clone(),
            rules_text: common.rules.rules_text.clone(),
            login_idle_sec: common.rules.login_idle_sec,
            monitor_off_min: common.rules.monitor_off_min,
        })
    }

    /// Наигранное по всем идущим сессиям без лимита
    pub fn spent_now(&self, now: i64) -> Result<Vec<SpentNow>> {
        let c = self.read();
        all(c, "SELECT * FROM sessions WHERE status IN ('active', 'paused') AND ends_at IS NULL", [], Session::from_row)?
            .iter()
            .map(|s| {
                let Spent { minutes, sum } = spent(c, s, now, self.tz)?;
                Ok(SpentNow { pc_id: s.pc_id, session_id: s.ext_id.clone(), minutes, sum })
            })
            .collect()
    }
}
