//! Что видит экран кассира: карта зала одним чтением базы, а не по пять запросов на компьютер, и кому что показывать.

use std::collections::{HashMap, HashSet};

use rusqlite::Connection;
use serde::Serialize;
use serde_json::json;

use super::bookings::{BookingRules, BookingView, upcoming};
use super::ids::{GameId, PackageId, PcId};
use super::prices::{NewPackage, package_row};
use super::report::Event;
use super::rules::{DiscountRules, GuestRules, ReferralRules, Tier, load};
use super::sessions::{SessionStatus, SessionView, view as session_view};
use super::settings::{AppsControl, flag};
use super::shifts::{Flow, ShiftView};
use super::staff::{Rights, Role};
use super::{Hall, all, one};
use crate::billing::{MINUTE, Tariff};
use crate::errors::{Code, Error, Result};
use crate::protocol::NetKind;

const DAY: i64 = 86_400_000;

/// Что связь знает о компьютере
#[derive(Debug, Clone, Copy, Default)]
pub struct Presence {
    pub online: bool,
    pub net: Option<NetKind>,
    pub wifi_refused: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PcStatus {
    Free,
    Busy,
    Paused,
    Service,
    Offline,
}

/// Компьютер на карте зала
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapPc {
    pub id: PcId,
    pub ext_id: String,
    pub name: String,
    pub zone: String,
    pub mac: String,
    pub call_at: Option<i64>,
    /// Бронь, которая держит компьютер сейчас, и ближайшая
    pub reservation: Option<BookingView>,
    pub next_booking: Option<BookingView>,
    pub paired: bool,
    pub online: bool,
    pub service: bool,
    pub status: PcStatus,
    pub session: Option<SessionView>,
    pub net: Option<NetKind>,
    /// Обрывов связи за сегодня
    pub drops: i64,
    pub wifi_refused: bool,
    pub muted: bool,
    /// Железо сменилось, администратор ещё не проверил
    pub hardware_changed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Package {
    pub id: PackageId,
    #[serde(flatten)]
    pub package: NewPackage,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameStat {
    pub id: GameId,
    pub name: String,
    pub total: i64,
    pub pcs: usize,
    pub by_day: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GameStats {
    pub days: Vec<String>,
    pub games: Vec<GameStat>,
}

/// Право, без которого кассир чего-то не может
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Right {
    Revenue,
    Payout,
    Free,
    Fine,
    Credit,
    Collect,
}

impl Rights {
    pub const ALL: Self = Self { revenue: true, payout: true, free: true, fine: true, credit: true, collect: true };

    pub fn has(self, r: Right) -> bool {
        match r {
            Right::Revenue => self.revenue,
            Right::Payout => self.payout,
            Right::Free => self.free,
            Right::Fine => self.fine,
            Right::Credit => self.credit,
            Right::Collect => self.collect,
        }
    }
}

impl ShiftView {
    /// Для того, кому выручка не положена: смена та же, денег в ней нет
    fn without_money(self) -> Self {
        let none = Flow { sales: 0, refunds: 0, net: 0 };
        Self {
            cash: none,
            card: none,
            other: none,
            cash_expected: 0,
            collected: 0,
            collections: Vec::new(),
            discrepancy: None,
            topups: 0,
            payouts: 0,
            from_balance: 0,
            bonuses: 0,
            bar: super::shifts::BarTotal { count: 0, total: 0 },
            money_hidden: true,
            ..self
        }
    }
}

/// Компьютер из базы, без сессии и броней
struct Pc {
    id: PcId,
    ext_id: String,
    name: String,
    zone: String,
    mac: String,
    call_at: Option<i64>,
    paired: bool,
    service: bool,
    hardware_changed: bool,
}

fn pcs(c: &Connection) -> Result<Vec<Pc>> {
    let sql = "SELECT id, ext_id, name, zone, mac, call_at, key_hash IS NOT NULL, service, hardware_was IS NOT NULL FROM pcs WHERE removed_at IS NULL ORDER BY sort, id";
    all(c, sql, [], |r| {
        Ok(Pc {
            id: r.get(0)?,
            ext_id: r.get(1)?,
            name: r.get(2)?,
            zone: r.get(3)?,
            mac: r.get(4)?,
            call_at: r.get(5)?,
            paired: r.get(6)?,
            service: r.get(7)?,
            hardware_changed: r.get(8)?,
        })
    })
}

impl Hall {
    /// Карта зала. `presence` — что о компьютере знает связь
    pub fn map(&self, now: i64, presence: impl Fn(PcId) -> Presence) -> Result<Vec<MapPc>> {
        let c = self.read();
        let mut sessions: HashMap<PcId, SessionView> = all(c, "SELECT id FROM sessions WHERE status IN ('active', 'paused')", [], |r| r.get(0))?
            .into_iter()
            .map(|id| session_view(c, id, now).map(|v| (v.pc_id, v)))
            .collect::<Result<_>>()?;
        let hold_from = now + load::<BookingRules>(c, "bookingRules")?.hold_before_min * MINUTE;
        let mut next: HashMap<PcId, BookingView> = HashMap::new();
        // По возрастанию начала: первая у компьютера — ближайшая
        for b in upcoming(c, now)? {
            next.entry(b.pc_id).or_insert(b);
        }
        let drops = self.drops_today(now)?;
        let map = pcs(c)?.into_iter().map(|pc| {
            let p = presence(pc.id);
            let session = sessions.remove(&pc.id);
            let next_booking = next.remove(&pc.id);
            let status = match &session {
                Some(s) if s.status == SessionStatus::Paused => PcStatus::Paused,
                Some(_) => PcStatus::Busy,
                None if pc.service => PcStatus::Service,
                None if p.online => PcStatus::Free,
                None => PcStatus::Offline,
            };
            MapPc {
                muted: session.as_ref().is_some_and(|s| self.muted.get(&pc.id) == Some(&s.ext_id)),
                reservation: next_booking.clone().filter(|b| b.from <= hold_from),
                next_booking,
                drops: drops.get(&pc.id).copied().unwrap_or(0),
                online: p.online,
                net: p.net.filter(|_| p.online),
                wifi_refused: !p.online && p.wifi_refused,
                status,
                session,
                id: pc.id,
                ext_id: pc.ext_id,
                name: pc.name,
                zone: pc.zone,
                mac: pc.mac,
                call_at: pc.call_at,
                paired: pc.paired,
                service: pc.service,
                hardware_changed: pc.hardware_changed,
            }
        });
        Ok(map.collect())
    }

    pub fn tariffs(&self) -> Result<Vec<Tariff>> {
        let rows: Vec<(String, i64, String)> =
            all(self.read(), "SELECT zone, hourly_rate, bands FROM tariffs ORDER BY zone", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        rows.into_iter()
            .map(|(zone, hourly_rate, bands)| {
                let bands = serde_json::from_str(&bands).map_err(|_| Error::hall(Code::Broken, "Тариф в базе испорчен"))?;
                Ok(Tariff { zone, hourly_rate, bands, discount_pct: 0 })
            })
            .collect()
    }

    pub fn packages(&self) -> Result<Vec<Package>> {
        let sql = "SELECT name, zone, minutes, until_minute, price, sale_from, sale_to, id FROM packages WHERE active = 1 ORDER BY id";
        all(self.read(), sql, [], |r| Ok(Package { id: r.get(7)?, package: package_row(r)? }))
    }

    /// Цены ведёт владелец на сайте: в кассе их не правят
    pub fn prices_from_site(&self) -> Result<bool> {
        Ok(flag(self.read(), "pricesFromSite")?.as_deref() == Some("1"))
    }

    pub fn own_prices(&self) -> Result<()> {
        if self.prices_from_site()? {
            Err(Error::hall(Code::PricesFromSite, "Цены задаёт владелец на сайте Tillo: Настройки → «ПК-зал» → «Цены зала»"))
        } else {
            Ok(())
        }
    }

    pub fn zone_of(&self, pc: PcId) -> Result<String> {
        Ok(super::pcs::pc(self.read(), pc)?.zone)
    }

    pub fn bonus_tiers(&self) -> Result<Vec<Tier>> {
        load(self.read(), "bonusTiers")
    }

    pub fn discount_rules(&self) -> Result<DiscountRules> {
        load(self.read(), "discountRules")
    }

    pub fn referral_rules(&self) -> Result<ReferralRules> {
        load(self.read(), "referralRules")
    }

    pub fn guest_rules(&self) -> Result<GuestRules> {
        load(self.read(), "guestRules")
    }

    pub fn booking_rules(&self) -> Result<BookingRules> {
        load(self.read(), "bookingRules")
    }

    pub fn apps_control(&self) -> Result<AppsControl> {
        load(self.read(), "appsControl")
    }

    pub fn exit_pin_set(&self) -> Result<bool> {
        Ok(flag(self.read(), "exitPin")?.is_some())
    }

    /// Сколько денег на балансах всех гостей
    pub fn total_balance(&self) -> Result<i64> {
        Ok(one(self.read(), "SELECT COALESCE(SUM(balance), 0) FROM guests", [], |r| r.get(0))?.unwrap_or(0))
    }

    /// Имя и версия программы каждого компьютера
    pub fn versions(&self) -> Result<Vec<(PcId, String, String)>> {
        all(self.read(), "SELECT id, name, version FROM pcs WHERE removed_at IS NULL ORDER BY sort, id", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
    }

    /* ---------- Кому что можно ---------- */

    pub fn rights_of(&self, role: Role) -> Result<Rights> {
        if role == Role::Admin { Ok(Rights::ALL) } else { self.rights() }
    }

    /// Без права — отказ с этими словами. Зовётся в той же работе, что и само действие: отнять право посередине нельзя
    pub fn need(&self, role: Role, right: Right, refusal: &'static str) -> Result<()> {
        if self.rights_of(role)?.has(right) { Ok(()) } else { Err(Error::hall(Code::Forbidden, refusal)) }
    }

    /// Смена глазами этого сотрудника
    pub fn shift_for(&self, role: Role, shift: ShiftView) -> Result<ShiftView> {
        Ok(if self.rights_of(role)?.revenue { shift } else { shift.without_money() })
    }

    /// Журнал глазами этого сотрудника: без права на выручку — без того, сколько должно было лежать в кассе
    pub fn journal_for(&self, role: Role, limit: i64) -> Result<Vec<Event>> {
        let mut events = self.events(limit)?;
        if !self.rights_of(role)?.revenue {
            for e in events.iter_mut().filter(|e| e.kind == "shift.close") {
                e.data = json!({ "cashCounted": e.data["cashCounted"], "moneyHidden": true });
            }
        }
        Ok(events)
    }

    /// Какие игры запускают: за последние `days` дней клуба, сегодня — последний. Убранные из списка — тоже
    pub fn game_stats(&self, now: i64, days: usize) -> Result<GameStats> {
        let c = self.read();
        let tz = self.tz * MINUTE;
        let today = (now + tz).div_euclid(DAY) * DAY - tz;
        let from = today - i64::try_from(days).unwrap_or(1).saturating_sub(1) * DAY;
        let labels = (0..days)
            .zip(0..)
            .map(|(_, i): (_, i64)| one(c, "SELECT date(?1 / 1000, 'unixepoch')", [from + i * DAY + tz], |r| r.get(0)).map(Option::unwrap_or_default));
        let labels: Vec<String> = labels.collect::<Result<_>>()?;
        let rows: Vec<(GameId, String, i64, PcId)> = all(
            c,
            "SELECT l.game_id, g.name, l.at, l.pc_id FROM game_launches l JOIN games g ON g.id = l.game_id WHERE l.at >= ?1 ORDER BY l.at",
            [from],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        let mut games: Vec<(GameStat, HashSet<PcId>)> = Vec::new();
        for (id, name, at, pc) in rows {
            let Some(day) = usize::try_from((at - from).div_euclid(DAY)).ok().filter(|d| *d < days) else { continue };
            let i = games.iter().position(|g| g.0.id == id).unwrap_or_else(|| {
                games.push((GameStat { id, name, total: 0, pcs: 0, by_day: vec![0; days] }, HashSet::new()));
                games.len() - 1
            });
            let (stat, pcs) = &mut games[i];
            stat.total += 1;
            stat.by_day[day] += 1;
            pcs.insert(pc);
            stat.pcs = pcs.len();
        }
        let mut games: Vec<GameStat> = games.into_iter().map(|g| g.0).collect();
        games.sort_by_cached_key(|g| (-g.total, g.name.to_lowercase()));
        Ok(GameStats { days: labels, games })
    }
}
