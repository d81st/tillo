//! Сессии: старт, продление, пауза, пересадка, поправка минут, завершение и конец по времени.

use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::bookings::{self, Comer};
use super::guests::{GuestView, guest};
use super::ids::{BookingId, GuestId, PcId, SessionId, ShiftId};
use super::money::{Of, Part, Payment, Way, record};
use super::passwords::Answer;
use super::pcs::{Pc, pc};
use super::prices::{Block, Buy, MAX_MINUTES, quote, tariff_for};
use super::shifts::{open_shift_id, require_shift};
use super::wallet::{Entry, Kind, lend, post, settle_debt, spend};
use super::{About, By, Hall, all, cut, log, new_ext_id, new_id, one, run, trim};
use crate::billing::{MINUTE, Purchase, Segment, Tariff, charge_for, played_minutes};
use crate::db::Tx;
use crate::errors::{Code, Error, Result};
use crate::words::words;

words! {
    pub enum SessionStatus {
        /// Компьютер ещё не ответил: денег нет, но место занято
        Starting = "starting",
        Active = "active",
        Paused = "paused",
        Done = "done",
        Cancelled = "cancelled",
    }

    pub enum Mode {
        Unlimited = "unlimited",
        Time = "time",
        Amount = "amount",
        Package = "package",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub id: SessionId,
    pub ext_id: String,
    pub pc_id: PcId,
    pub pc_name: String,
    pub zone: String,
    pub guest_name: String,
    pub guest_id: Option<GuestId>,
    pub mode: Mode,
    pub status: SessionStatus,
    pub started_at: i64,
    pub ends_at: Option<i64>,
    pub paused_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub planned_minutes: Option<i64>,
    pub played_minutes: i64,
    /// Сколько осталось, мс; без лимита — пусто
    pub remaining_ms: Option<i64>,
    pub paid: i64,
    pub charge: Option<i64>,
    pub refund: i64,
    #[serde(flatten)]
    pub payment: Payment,
    /// Гость сел сам, своим логином
    #[serde(rename = "self")]
    pub by_guest: bool,
}

pub(super) struct Session {
    pub id: SessionId,
    pub ext_id: String,
    pub pc_id: PcId,
    pc_name: String,
    zone: String,
    pub guest_name: String,
    pub guest_id: Option<GuestId>,
    mode: Mode,
    pub status: SessionStatus,
    tariff: String,
    started_at: i64,
    pub ends_at: Option<i64>,
    pub paused_at: Option<i64>,
    ended_at: Option<i64>,
    planned_minutes: Option<i64>,
    paid: i64,
    charge: Option<i64>,
    refund: i64,
    payment: Payment,
    /// Сколько из оплаченного с баланса было бонусом
    bonus: i64,
    operator: String,
}

impl Session {
    pub(super) fn from_row(r: &Row) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get("id")?,
            ext_id: r.get("ext_id")?,
            pc_id: r.get("pc_id")?,
            pc_name: r.get("pc_name")?,
            zone: r.get("zone")?,
            guest_name: r.get("guest_name")?,
            guest_id: r.get("guest_id")?,
            mode: r.get("mode")?,
            status: r.get("status")?,
            tariff: r.get("tariff")?,
            started_at: r.get("started_at")?,
            ends_at: r.get("ends_at")?,
            paused_at: r.get("paused_at")?,
            ended_at: r.get("ended_at")?,
            planned_minutes: r.get("planned_minutes")?,
            paid: r.get("paid")?,
            charge: r.get("charge")?,
            refund: r.get("refund")?,
            payment: Payment { cash: r.get("cash")?, card: r.get("card")?, other: r.get("other")?, balance: r.get("balance")? },
            bonus: r.get("bonus")?,
            operator: r.get("operator")?,
        })
    }

    fn about(&self) -> About {
        About { pc: Some(self.pc_id), session: Some(self.id) }
    }

    fn guest(&self, c: &Connection, now: i64) -> Result<Option<GuestView>> {
        self.guest_id.map(|id| guest(c, id, now)).transpose()
    }

    /// С какого момента пойдут добавленные минуты: с конца купленного; на паузе конец сдвинется на её длину
    fn extend_from(&self, ends_at: i64, now: i64) -> i64 {
        (ends_at + self.paused_at.map_or(0, |p| now - p)).max(now)
    }

    /// Чем кончится, если завершить сейчас: на паузе игра закончилась в её начале
    pub(super) fn settle(&self, c: &Connection, now: i64, tz: i64) -> Result<Settled> {
        let until = self.paused_at.unwrap_or(now);
        let mut segments = segments(c, self.id)?;
        let played = played_minutes(&segments, until);
        let tariff: Tariff = serde_json::from_str(&self.tariff).map_err(|_| Error::hall(Code::Broken, "Тариф сессии в базе испорчен"))?;
        let bought = if self.ends_at.is_some() {
            let planned = self.planned_minutes.unwrap_or(0);
            let sold: i64 = one(c, "SELECT COALESCE(SUM(minutes), 0) FROM session_blocks WHERE session_id = ?1", [self.id], |r| r.get(0))?.unwrap_or(0);
            // Снятые штрафом минуты не возвращаются: они считаются сыгранными сразу после игры гостя
            let fined = (sold - planned).max(0);
            for s in &mut segments {
                s.to.get_or_insert(until);
            }
            segments.push(Segment { from: until, to: Some(until + fined * MINUTE) });
            Some(Purchase { paid: self.paid, minutes: planned + fined })
        } else {
            None
        };
        Ok(Settled { until, played, charge: charge_for(bought, &tariff, &segments, until, tz) })
    }
}

pub(super) struct Settled {
    until: i64,
    pub played: i64,
    pub charge: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StopPreview {
    pub charge: i64,
    pub refund: i64,
    pub to_pay: i64,
    pub played_minutes: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct Start<'a> {
    pub pc_id: PcId,
    pub guest_name: &'a str,
    /// Гость с аккаунтом
    pub guest_id: Option<GuestId>,
    /// Пришёл по этой брони
    pub booking_id: Option<BookingId>,
    /// Кассир подтвердил: сажаем, несмотря на чужую бронь
    pub ignore_booking: bool,
    /// Пусто — без лимита, оплата при завершении
    pub buy: Option<Buy>,
    pub payment: Payment,
}

/// Начатый старт: компьютеру отправлено «сними блокировку», денег ещё нет. Дальше — [`Hall::confirm_start`] или
/// [`Hall::cancel_start`]; оба забирают это значение, поэтому дважды подтвердить или принять деньги нельзя
#[must_use = "старт надо подтвердить или отменить, иначе компьютер останется занятым"]
#[derive(Debug)]
pub struct Starting {
    session: SessionId,
    pc: PcId,
    at: i64,
    pc_name: String,
    buy: Option<(Buy, Block)>,
    payment: Payment,
    guest: Option<GuestView>,
    /// Столько даётся в долг: долг возникает вместе с сессией, а не до неё
    lend: i64,
    /// Своя бронь: закроется вместе со стартом
    arriving: Option<BookingId>,
    /// Гость сел сам, по логину
    by_login: bool,
}

/// Гость вошёл по логину: сел и ждёт ответа компьютера или вернулся в свою же сессию (компьютер перезагружался)
#[derive(Debug)]
pub enum LoggedIn {
    Starting(Starting),
    Back(SessionView),
}

impl Starting {
    /// Какой компьютер должен ответить
    pub fn pc_id(&self) -> PcId {
        self.pc
    }

    pub fn pc_name(&self) -> &str {
        &self.pc_name
    }
}

/// Что сделала проверка «раз в секунду»: кого закрыла и кого не смогла (остальным это не мешает)
#[derive(Debug, Default)]
pub struct Ticked {
    pub closed: Vec<SessionView>,
    pub failed: Vec<(SessionId, Error)>,
    /// Остальные дела раз в секунду, которые не получились: отметка «касса работает», брони
    pub trouble: Vec<Error>,
}

/// Компьютер не на связи; `since` — с какого момента (касса только что запустилась — не знает)
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offline {
    pub pc_id: PcId,
    pub since: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineSession {
    pub session_id: SessionId,
    pub pc_id: PcId,
    pub pc_name: String,
    pub guest_name: String,
    pub since: Option<i64>,
}

/// Сколько минут за один вход даётся в долг
const CREDIT_SESSION_MINUTES: i64 = 240;
/// Так подписаны сессии, которые гость начал и закончил сам
const GUEST: &str = "гость";

fn segments(c: &Connection, id: SessionId) -> Result<Vec<Segment>> {
    all(c, "SELECT from_ms, to_ms FROM session_segments WHERE session_id = ?1 ORDER BY id", [id], |r| Ok(Segment { from: r.get(0)?, to: r.get(1)? }))
}

/// Сколько минут сыграно к `now`
pub(super) fn played(c: &Connection, id: SessionId, now: i64) -> Result<i64> {
    Ok(played_minutes(&segments(c, id)?, now))
}

fn session(c: &Connection, id: SessionId) -> Result<Session> {
    one(c, "SELECT * FROM sessions WHERE id = ?1", [id], Session::from_row)?.ok_or_else(|| Error::hall(Code::NotFound, "Сессия не найдена"))
}

fn running(c: &Connection, id: SessionId) -> Result<Session> {
    let s = session(c, id)?;
    match s.status {
        SessionStatus::Active | SessionStatus::Paused => Ok(s),
        SessionStatus::Starting | SessionStatus::Done | SessionStatus::Cancelled => Err(Error::hall(Code::NotActive, "Сессия уже завершена")),
    }
}

/// На компьютере кто-то сидит (или вот-вот сядет)
pub(super) fn open_on(c: &Connection, pc: PcId) -> Result<bool> {
    Ok(one(c, "SELECT 1 FROM sessions WHERE pc_id = ?1 AND status IN ('starting', 'active', 'paused')", [pc], |_| Ok(()))?.is_some())
}

/// Компьютер свободен: в зале, не на обслуживании, без сессии
fn free_pc(c: &Connection, id: PcId) -> Result<Pc> {
    let pc = pc(c, id)?;
    if pc.service {
        return Err(Error::hall(Code::PcService, format!("«{}» на обслуживании", pc.name)));
    }
    if open_on(c, pc.id)? {
        return Err(Error::hall(Code::PcBusy, format!("«{}» уже занят", pc.name)));
    }
    Ok(pc)
}

pub(super) fn view(c: &Connection, id: SessionId, now: i64) -> Result<SessionView> {
    let s = session(c, id)?;
    let played_minutes = played_minutes(&segments(c, id)?, s.ended_at.unwrap_or(now));
    let open = matches!(s.status, SessionStatus::Starting | SessionStatus::Active | SessionStatus::Paused);
    Ok(SessionView {
        remaining_ms: s.ends_at.filter(|_| open).map(|end| (end - s.paused_at.unwrap_or(now)).max(0)),
        by_guest: s.operator == GUEST,
        id: s.id,
        ext_id: s.ext_id,
        pc_id: s.pc_id,
        pc_name: s.pc_name,
        zone: s.zone,
        guest_name: s.guest_name,
        guest_id: s.guest_id,
        mode: s.mode,
        status: s.status,
        started_at: s.started_at,
        ends_at: s.ends_at,
        paused_at: s.paused_at,
        ended_at: s.ended_at,
        planned_minutes: s.planned_minutes,
        played_minutes,
        paid: s.paid,
        charge: s.charge,
        refund: s.refund,
        payment: s.payment,
    })
}

pub(super) fn guest_session(c: &Connection, guest: GuestId) -> Result<Option<Session>> {
    one(c, "SELECT * FROM sessions WHERE guest_id = ?1 AND status IN ('starting', 'active', 'paused')", [guest], Session::from_row)
}

fn mismatch(paid: i64, amount: i64) -> Error {
    Error::hall(Code::PaymentMismatch, format!("Оплата {paid} не равна сумме {amount}"))
}

fn unlimited() -> Error {
    Error::hall(Code::Unlimited, "Сессия без лимита — продлевать нечего")
}

/// Смена, в которую пойдут деньги: нужна, когда они проходят через кассу
fn shift_for(c: &Connection, through_drawer: bool) -> Result<Option<ShiftId>> {
    if through_drawer { require_shift(c).map(Some) } else { open_shift_id(c) }
}

fn add_block(c: &Tx, session: SessionId, buy: Buy, b: &Block, p: &Payment, now: i64) -> Result<()> {
    run(
        c,
        "INSERT INTO session_blocks (session_id, kind, title, minutes, amount, cash, card, other, balance, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        (session, buy.mode(), &b.title, b.minutes, b.amount, p.cash, p.card, p.other, p.balance, now),
    )?;
    Ok(())
}

fn close_segment(c: &Tx, session: SessionId, at: i64) -> Result<()> {
    run(c, "UPDATE session_segments SET to_ms = ?1 WHERE session_id = ?2 AND to_ms IS NULL", (at, session))?;
    Ok(())
}

/// Время вышло: закрыть по времени окончания, даже если касса заметила позже
fn expire(c: &Tx, by: By, id: SessionId) -> Result<(SessionView, Vec<PcId>)> {
    let s = session(c, id)?;
    close_segment(c, id, s.ends_at.unwrap_or(by.now))?;
    run(
        c,
        "UPDATE sessions SET status = 'done', ended_at = ends_at, charge = paid,
         balance_after = (SELECT balance FROM guests WHERE id = sessions.guest_id) WHERE id = ?1",
        [id],
    )?;
    log(c, by, "session.expire", s.about(), &json!({}))?;
    if let Some(guest) = s.guest_id {
        settle_debt(c, by, guest)?;
    }
    Ok((view(c, id, by.now)?, vec![s.pc_id]))
}

/// Пауза с момента `at`: пропал свет — с потери связи, а не когда заметил кассир. Не раньше начала отрезка
fn pause(c: &Tx, by: By, id: SessionId, at: i64) -> Result<(SessionView, Vec<PcId>)> {
    let s = running(c, id)?;
    if s.status == SessionStatus::Paused {
        return Ok((view(c, id, by.now)?, vec![]));
    }
    let start: Option<i64> = one(c, "SELECT from_ms FROM session_segments WHERE session_id = ?1 AND to_ms IS NULL", [id], |r| r.get(0))?;
    let from = at.max(start.unwrap_or(by.now)).min(by.now);
    run(c, "UPDATE sessions SET status = 'paused', paused_at = ?1 WHERE id = ?2", (from, id))?;
    close_segment(c, id, from)?;
    let data = if from < by.now { json!({ "from": from, "backMinutes": (by.now - from + MINUTE / 2) / MINUTE }) } else { json!({}) };
    log(c, by, "session.pause", s.about(), &data)?;
    Ok((view(c, id, by.now)?, vec![s.pc_id]))
}

/// Первая половина старта внутри записи; `lend` — сколько дать в долг, когда компьютер ответит
fn begin(c: &Tx, by: By, i: &Start, lend: i64, online: bool, tz: i64) -> Result<Starting> {
    let pc = free_pc(c, i.pc_id)?;
    let arriving = bookings::check(c, &pc, Comer { booking: i.booking_id, guest: i.guest_id, anyway: i.ignore_booking }, by.now, tz)?;
    if !online {
        return Err(Error::hall(Code::PcOffline, format!("«{}» не на связи", pc.name)));
    }
    let guest = i.guest_id.map(|id| guest(c, id, by.now)).transpose()?;
    if let Some(g) = &guest {
        // Один аккаунт — одна идущая сессия
        if !g.active {
            return Err(Error::hall(Code::GuestOff, format!("Аккаунт гостя «{}» закрыт", g.name)));
        }
        if let Some(s) = guest_session(c, g.id)? {
            return Err(Error::hall(Code::GuestBusy, format!("«{}» уже играет за «{}»", g.name, s.pc_name)));
        }
    }
    i.payment.check(guest.clone().map(|g| GuestView { balance: g.balance + lend, ..g }).as_ref())?;
    shift_for(c, i.payment.drawer() > 0 || i.buy.is_none())?;
    let tariff = tariff_for(c, &pc.zone, i.guest_id)?;
    let block = i.buy.map(|b| quote(c, &pc.zone, i.guest_id, b, by.now, by.now, tz)).transpose()?;
    let paid = i.payment.total();
    match &block {
        Some(b) if paid != b.amount => return Err(mismatch(paid, b.amount)),
        None if paid != 0 => return Err(Error::hall(Code::PaymentMismatch, "Без лимита оплата принимается при завершении")),
        _ => {}
    }
    let name = match (trim(i.guest_name), &guest) {
        ("", Some(g)) => &g.name,
        (name, _) => name,
    };
    run(
        c,
        "INSERT INTO sessions (ext_id, pc_id, pc_name, zone, guest_name, guest_id, mode, status, tariff, started_at, ends_at, planned_minutes, operator)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'starting', ?8, ?9, ?10, ?11, ?12)",
        (
            new_ext_id(),
            pc.id,
            &pc.name,
            &pc.zone,
            cut(name, 80),
            i.guest_id,
            i.buy.map_or(Mode::Unlimited, Buy::mode),
            json!(tariff).to_string(),
            by.now,
            block.as_ref().map(|b| by.now + b.minutes * MINUTE),
            block.as_ref().map(|b| b.minutes),
            by.operator,
        ),
    )?;
    let session = new_id(c);
    Ok(Starting { session, pc: pc.id, at: by.now, pc_name: pc.name, buy: i.buy.zip(block), payment: i.payment, guest, lend, arriving, by_login: false })
}

/// Завершение внутри записи
fn stop(c: &Tx, by: By, id: SessionId, p: &Payment, refund_to: Option<Part>, tz: i64) -> Result<SessionView> {
    let s = running(c, id)?;
    let done = s.settle(c, by.now, tz)?;
    let guest = s.guest(c, by.now)?;
    let to_balance = refund_to == Some(Part::Balance);
    if to_balance && guest.is_none() {
        return Err(Error::hall(Code::Validation, "Вернуть на баланс можно только гостю с аккаунтом"));
    }
    let limited = s.ends_at.is_some();
    let (parts, refund, back) = if limited {
        let mut left = s.payment;
        let refund = s.paid - done.charge;
        let back = left.take(refund, refund_to.into_iter().chain(Part::DRAWER).chain([Part::Balance]));
        (left, refund, back)
    } else {
        p.check(guest.as_ref())?;
        if p.total() != done.charge {
            return Err(mismatch(p.total(), done.charge));
        }
        (*p, 0, Payment::default())
    };
    // Через кассу: оплата «без лимита» и возврат деньгами. Возврат на баланс оставляет деньги в кассе
    let (moved, way) = match (limited, to_balance) {
        (true, true) => (Payment::default(), Way::Refund),
        (true, false) => (back, Way::Refund),
        (false, _) => (*p, Way::Sale),
    };
    let shift = shift_for(c, moved.drawer() > 0)?;
    close_segment(c, id, done.until)?;
    if let Some(shift) = shift {
        record(c, shift, Of::Session(id), &moved, by, way)?;
    }
    if let Some(g) = &guest {
        if limited {
            give_back(c, by, &s, g.id, &back, to_balance, shift)?;
        } else if parts.balance > 0 {
            spend(c, by, g.id, id, shift, parts.balance, &s.pc_name)?;
        }
    }
    let balance_after = s.guest(c, by.now)?.map(|g| g.balance);
    run(
        c,
        "UPDATE sessions SET status = 'done', ended_at = ?1, paused_at = NULL, charge = ?2, refund = ?3, cash = ?4, card = ?5, other = ?6, balance = ?7,
         balance_after = ?8 WHERE id = ?9",
        (done.until, done.charge, refund, parts.cash, parts.card, parts.other, parts.balance, balance_after, id),
    )?;
    log(c, by, "session.stop", s.about(), &json!({ "charge": done.charge, "refund": refund }))?;
    if let Some(g) = &guest {
        settle_debt(c, by, g.id)?;
    }
    view(c, id, by.now)
}

/// Несыгранное — на баланс: оплаченное с баланса возвращается как было, деньги из кассы становятся пополнением
fn give_back(c: &Tx, by: By, s: &Session, guest: GuestId, back: &Payment, to_balance: bool, shift: Option<ShiftId>) -> Result<()> {
    let entry = Entry { shift, session: Some(s.id), ..Entry::default() };
    if back.balance > 0 {
        // Бонус тратится первым — значит, возвращается последним
        let bonus = back.balance - back.balance.min(s.payment.balance - s.bonus);
        post(c, by, guest, Kind::Return, back.balance, &Entry { bonus, note: &s.pc_name, ..entry })?;
        if bonus > 0 {
            run(c, "UPDATE sessions SET bonus = bonus - ?1 WHERE id = ?2", (bonus, s.id))?;
        }
    }
    if to_balance && back.drawer() > 0 {
        let note = format!("Остаток сессии, {}", s.pc_name);
        post(c, by, guest, Kind::Topup, back.drawer(), &Entry { money: Payment { balance: 0, ..*back }, note: &note, ..entry })?;
    }
    Ok(())
}

impl Hall {
    /// Первая половина старта: всё проверить и занять компьютер. Время и деньги — после его ответа
    pub fn begin_start(&mut self, by: By, i: &Start, online: bool) -> Result<Starting> {
        self.license.can_sell(by.now)?;
        let tz = self.tz;
        self.write(|c| {
            let s = begin(c, by, i, 0, online, tz)?;
            let pc = s.pc;
            Ok((s, vec![pc]))
        })
    }

    /// Гость сам сел за компьютер: логин и ПИН. Покупается столько минут, на сколько хватает баланса (доверенному —
    /// и лимита долга); уйдёт раньше — несыгранное вернётся
    pub fn begin_login(&mut self, now: i64, pc_id: PcId, answer: &Answer<GuestId>, accept_rules: bool, online: bool) -> Result<LoggedIn> {
        let pc = pc(self.read(), pc_id)?;
        let guest = self.admit(now, pc_id, answer, accept_rules)?;
        let allowed = self.license.can_sell(now);
        let tz = self.tz;
        self.write(|c| {
            if let Some(s) = guest_session(c, guest.id)? {
                if s.pc_id == pc_id && s.status != SessionStatus::Starting {
                    return Ok((LoggedIn::Back(view(c, s.id, now)?), vec![]));
                }
                return Err(Error::hall(Code::GuestBusy, format!("Вы уже играете за «{}»", s.pc_name)));
            }
            // Компьютер держит чужая бронь — гость садится за другой
            bookings::check(c, &pc, Comer { guest: Some(guest.id), ..Comer::default() }, now, tz)?;
            let tariff = tariff_for(c, &pc.zone, Some(guest.id))?;
            let lend = (tariff.price_for_minutes(now, CREDIT_SESSION_MINUTES, tz) - guest.balance).max(0).min(guest.available_credit());
            let has = guest.balance + lend;
            let mut minutes = tariff.minutes_for_amount(now, has, tz, MAX_MINUTES);
            // Цена округляется вверх до 100 сум — на последние минуты может не хватить нескольких сумов
            while minutes > 0 && tariff.price_for_minutes(now, minutes, tz) > has {
                minutes -= 1;
            }
            if minutes < 1 {
                return Err(Error::hall(Code::NoBalance, "На балансе не хватает и на минуту — пополните его у администратора"));
            }
            let payment = Payment { balance: tariff.price_for_minutes(now, minutes, tz), ..Payment::default() };
            let start =
                Start { pc_id, guest_name: "", guest_id: Some(guest.id), booking_id: None, ignore_booking: false, buy: Some(Buy::Time { minutes }), payment };
            // Вернуться в свою сессию можно и с кончившейся лицензией, начать новую — нет
            allowed?;
            let s = begin(c, By { now, operator: GUEST }, &start, lend, online, tz)?;
            Ok((LoggedIn::Starting(Starting { by_login: true, ..s }), vec![pc_id]))
        })
    }

    /// Гость закончил сам: несыгранное возвращается на баланс
    pub fn logout(&mut self, now: i64, pc_id: PcId) -> Result<SessionView> {
        let tz = self.tz;
        self.write(|c| {
            let s = one(c, "SELECT * FROM sessions WHERE pc_id = ?1 AND status IN ('active', 'paused')", [pc_id], Session::from_row)?;
            let Some((s, guest)) = s.and_then(|s| s.guest_id.map(|g| (s, g))) else {
                return Err(Error::hall(Code::NotActive, "Завершить сессию может администратор"));
            };
            let mut payment = Payment::default();
            if s.ends_at.is_none() {
                // Без лимита — оплата в конце: с баланса, если хватает
                payment.balance = s.settle(c, now, tz)?.charge;
                if payment.balance > self::guest(c, guest, now)?.balance {
                    return Err(Error::hall(Code::NoBalance, "На балансе не хватает — оплатите у администратора"));
                }
            }
            let done = stop(c, By { now, operator: GUEST }, s.id, &payment, Some(Part::Balance), tz)?;
            log(c, By { now, operator: "" }, "guest.logout", s.about(), &json!({ "guest": s.guest_name }))?;
            Ok((done, vec![pc_id]))
        })
    }

    /// Компьютер ответил: время пошло (с начала старта), деньги — в ту смену, что открыта сейчас.
    /// Не получилось — старт отменён, компьютер снова свободен
    pub fn confirm_start(&mut self, by: By, start: Starting) -> Result<SessionView> {
        let out = self.write(|c| {
            let Starting { session: id, pc, at, ref pc_name, ref buy, ref payment, ref guest, lend: credit, arriving, by_login } = start;
            let shift = shift_for(c, payment.drawer() > 0 || buy.is_none())?;
            let amount = buy.as_ref().map_or(0, |(_, b)| b.amount);
            run(
                c,
                "UPDATE sessions SET status = 'active', shift_id = ?1, paid = ?2, cash = ?3, card = ?4, other = ?5, balance = ?6 WHERE id = ?7",
                (shift, amount, payment.cash, payment.card, payment.other, payment.balance, id),
            )?;
            run(c, "INSERT INTO session_segments (session_id, from_ms) VALUES (?1, ?2)", (id, at))?;
            if let Some((buy, block)) = buy {
                add_block(c, id, *buy, block, payment, at)?;
            }
            if let Some(shift) = shift {
                record(c, shift, Of::Session(id), payment, By { now: at, ..by }, Way::Sale)?;
            }
            if let Some(g) = guest {
                if credit > 0 {
                    lend(c, by, at, g.id, credit, Some(pc))?;
                }
                if payment.balance > 0 {
                    spend(c, By { now: at, ..by }, g.id, id, shift, payment.balance, pc_name)?;
                }
            }
            let data =
                json!({ "mode": buy.as_ref().map_or(Mode::Unlimited, |(b, _)| b.mode()), "minutes": buy.as_ref().map(|(_, b)| b.minutes), "amount": amount });
            let about = About { pc: Some(pc), session: Some(id) };
            log(c, by, "session.start", about, &data)?;
            if let Some(booking) = arriving {
                bookings::arrive(c, booking, by.now)?;
            }
            if let Some(g) = guest.as_ref().filter(|_| by_login) {
                log(c, By { operator: "", ..by }, "guest.login", about, &json!({ "guest": g.name }))?;
            }
            Ok((view(c, id, by.now)?, vec![]))
        });
        if out.is_err() {
            self.cancel_start(start)?;
        }
        out
    }

    /// Компьютер не ответил: сессии не было, денег не брали
    pub fn cancel_start(&mut self, start: Starting) -> Result<()> {
        self.write(|c| {
            run(c, "UPDATE sessions SET status = 'cancelled', ended_at = started_at WHERE id = ?1", [start.session])?;
            Ok(((), vec![start.pc]))
        })
    }

    /// Продлить. Цена — по тарифу того времени, когда добавленные минуты будут сыграны
    pub fn extend_session(&mut self, by: By, id: SessionId, buy: Buy, p: &Payment) -> Result<SessionView> {
        let tz = self.tz;
        self.write(|c| {
            let s = running(c, id)?;
            let ends_at = s.ends_at.ok_or_else(unlimited)?;
            p.check(s.guest(c, by.now)?.as_ref())?;
            let shift = shift_for(c, p.drawer() > 0)?;
            let b = quote(c, &s.zone, s.guest_id, buy, s.extend_from(ends_at, by.now), by.now, tz)?;
            if p.total() != b.amount {
                return Err(mismatch(p.total(), b.amount));
            }
            if s.planned_minutes.unwrap_or(0) + b.minutes > MAX_MINUTES {
                return Err(Error::hall(Code::Validation, "Сессия — не длиннее 3 суток"));
            }
            run(
                c,
                "UPDATE sessions SET ends_at = ends_at + ?1, planned_minutes = planned_minutes + ?2, paid = paid + ?3,
                 cash = cash + ?4, card = card + ?5, other = other + ?6, balance = balance + ?7 WHERE id = ?8",
                (b.minutes * MINUTE, b.minutes, b.amount, p.cash, p.card, p.other, p.balance, id),
            )?;
            add_block(c, id, buy, &b, p, by.now)?;
            if let Some(shift) = shift {
                record(c, shift, Of::Session(id), p, by, Way::Sale)?;
            }
            if let Some(guest) = s.guest_id.filter(|_| p.balance > 0) {
                spend(c, by, guest, id, shift, p.balance, &format!("Продление, {}", s.pc_name))?;
            }
            log(c, by, "session.extend", s.about(), &json!({ "minutes": b.minutes, "amount": b.amount }))?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Сколько минут и денег в продлении — до оплаты
    pub fn quote_extend(&self, id: SessionId, buy: Buy, now: i64) -> Result<Block> {
        let c = self.read();
        let s = running(c, id)?;
        quote(c, &s.zone, s.guest_id, buy, s.extend_from(s.ends_at.ok_or_else(unlimited)?, now), now, self.tz)
    }

    /// Пауза; `at` — с момента в прошлом
    pub fn pause_session(&mut self, by: By, id: SessionId, at: Option<i64>) -> Result<SessionView> {
        self.write(|c| pause(c, by, id, at.unwrap_or(by.now)))
    }

    /// Продолжить: конец сдвигается на длину паузы
    pub fn resume_session(&mut self, by: By, id: SessionId) -> Result<SessionView> {
        self.write(|c| {
            let s = running(c, id)?;
            let Some(paused_at) = s.paused_at.filter(|_| s.status == SessionStatus::Paused) else {
                return Ok((view(c, id, by.now)?, vec![]));
            };
            run(c, "UPDATE sessions SET status = 'active', paused_at = NULL, ends_at = ends_at + ?1 WHERE id = ?2", (by.now - paused_at, id))?;
            run(c, "INSERT INTO session_segments (session_id, from_ms) VALUES (?1, ?2)", (id, by.now))?;
            log(c, by, "session.resume", s.about(), &json!({}))?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Пересадить на другой компьютер той же зоны: время и деньги — как были
    pub fn move_session(&mut self, by: By, id: SessionId, to: PcId, online: bool, ignore_booking: bool) -> Result<SessionView> {
        let tz = self.tz;
        self.write(|c| {
            let s = running(c, id)?;
            let to = pc(c, to)?;
            if to.id == s.pc_id {
                return Ok((view(c, id, by.now)?, vec![]));
            }
            if to.zone != s.zone {
                return Err(Error::hall(Code::WrongZone, "Пересадка — в пределах одной зоны. В другую зону: завершите сессию и начните новую"));
            }
            let to = free_pc(c, to.id)?;
            let arriving = bookings::check(c, &to, Comer { guest: s.guest_id, anyway: ignore_booking, ..Comer::default() }, by.now, tz)?;
            if !online {
                return Err(Error::hall(Code::PcOffline, format!("«{}» не на связи", to.name)));
            }
            if let Some(booking) = arriving {
                bookings::arrive(c, booking, by.now)?;
            }
            run(c, "UPDATE sessions SET pc_id = ?1, pc_name = ?2 WHERE id = ?3", (to.id, &to.name, id))?;
            log(c, by, "session.move", About { pc: Some(to.id), session: Some(id) }, &json!({ "from": s.pc_id }))?;
            Ok((view(c, id, by.now)?, vec![to.id, s.pc_id]))
        })
    }

    /// Бесплатное время (плюс) или штраф (минус): сдвигает конец, деньги не двигает. Причина — в журнал
    pub fn adjust_session(&mut self, by: By, id: SessionId, minutes: i64, reason: &str) -> Result<SessionView> {
        self.write(|c| {
            let s = running(c, id)?;
            let reason = trim(reason);
            if minutes == 0 || !(-240..=240).contains(&minutes) {
                return Err(Error::hall(Code::Validation, "Минуты — целое число от 1 до 240, со знаком минус для штрафа"));
            }
            if reason.is_empty() {
                return Err(Error::hall(Code::Validation, "Укажите причину — она запишется в журнал"));
            }
            let ends_at = s.ends_at.ok_or_else(|| Error::hall(Code::Unlimited, "У сессии без лимита нет конца — менять нечего"))?;
            let left = ends_at - s.paused_at.unwrap_or(by.now);
            if minutes < 0 && -minutes * MINUTE > left {
                return Err(Error::hall(Code::Validation, format!("Осталось {} мин — больше не снять", left.div_euclid(MINUTE))));
            }
            if s.planned_minutes.unwrap_or(0) + minutes > MAX_MINUTES {
                return Err(Error::hall(Code::Validation, "Сессия — не длиннее 3 суток"));
            }
            run(c, "UPDATE sessions SET ends_at = ends_at + ?1, planned_minutes = planned_minutes + ?2 WHERE id = ?3", (minutes * MINUTE, minutes, id))?;
            let kind = if minutes > 0 { "session.free" } else { "session.fine" };
            log(c, by, kind, s.about(), &json!({ "minutes": minutes, "reason": reason, "guest": s.guest_name }))?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Завершить. Сыграно не всё — разница возвращается: сначала способом `refund_to`, потом остальными. Без лимита —
    /// оплата сейчас
    pub fn stop_session(&mut self, by: By, id: SessionId, p: &Payment, refund_to: Option<Part>) -> Result<SessionView> {
        let tz = self.tz;
        self.write(|c| {
            let v = stop(c, by, id, p, refund_to, tz)?;
            let pc = v.pc_id;
            Ok((v, vec![pc]))
        })
    }

    /// Что будет, если завершить прямо сейчас
    pub fn preview_stop(&self, id: SessionId, now: i64) -> Result<StopPreview> {
        let s = running(self.read(), id)?;
        let done = s.settle(self.read(), now, self.tz)?;
        let limited = s.ends_at.is_some();
        Ok(StopPreview {
            charge: done.charge,
            refund: if limited { s.paid - done.charge } else { 0 },
            to_pay: if limited { 0 } else { done.charge },
            played_minutes: done.played,
        })
    }

    /// Раз в секунду: отметиться, снять неявки по броням, закрыть сессии, у которых вышло время. Каждое — своей записью:
    /// застряло одно, остальное идёт дальше
    pub fn tick(&mut self, now: i64) -> Result<Ticked> {
        let mut out = Ticked::default();
        out.trouble.extend(self.alive(now).err());
        out.trouble.extend(self.touch_license(now).err());
        out.trouble.extend(self.clear_coming(now).err());
        out.trouble.extend(self.tick_bookings(now).err());
        let due: Vec<SessionId> =
            all(self.read(), "SELECT id FROM sessions WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?1", [now], |r| r.get(0))?;
        for id in due {
            match self.write(|c| expire(c, By { now, operator: "" }, id)) {
                Ok(v) => out.closed.push(v),
                Err(e) => out.failed.push((id, e)),
            }
        }
        Ok(out)
    }

    /// Идущие сессии на компьютерах, которых нет на связи, — кандидаты на паузу, когда погас свет
    pub fn offline_sessions(&self, now: i64, offline: &[Offline]) -> Result<Vec<OfflineSession>> {
        let sql = "SELECT id, pc_id, pc_name, guest_name FROM sessions WHERE status = 'active' AND (ends_at IS NULL OR ends_at > ?1) ORDER BY pc_name";
        let mut list = all(self.read(), sql, [now], |r| {
            Ok(OfflineSession { session_id: r.get(0)?, pc_id: r.get(1)?, pc_name: r.get(2)?, guest_name: r.get(3)?, since: None })
        })?;
        list.retain_mut(|s| offline.iter().find(|o| o.pc_id == s.pc_id).map(|o| s.since = o.since).is_some());
        Ok(list)
    }

    /// «Пауза всем, кто пропал со связи» — с момента, когда компьютер пропал. `only` — сессии из списка, что видел кассир.
    /// Сама касса паузу не ставит: гость мог выдернуть кабель и играть дальше
    pub fn pause_offline(&mut self, by: By, offline: &[Offline], only: Option<&[SessionId]>) -> Result<Vec<SessionView>> {
        let gone = self.offline_sessions(by.now, offline)?;
        self.write(|c| {
            let (mut out, mut pcs) = (Vec::new(), Vec::new());
            for x in gone.iter().filter(|x| only.is_none_or(|ids| ids.contains(&x.session_id))) {
                let ends_at = session(c, x.session_id)?.ends_at;
                // Время вышло ещё до отключения — паузить нечего
                if x.since.zip(ends_at).is_some_and(|(since, end)| end <= since) {
                    continue;
                }
                let (paused, changed) = pause(c, by, x.session_id, x.since.unwrap_or(by.now))?;
                out.push(paused);
                pcs.extend(changed);
            }
            if !out.is_empty() {
                let names: Vec<&str> = out.iter().map(|v| v.pc_name.as_str()).collect();
                log(c, by, "sessions.pause_offline", About::default(), &json!({ "count": out.len(), "pcs": names }))?;
            }
            Ok((out, pcs))
        })
    }

    pub fn session(&self, id: SessionId, now: i64) -> Result<SessionView> {
        view(self.read(), id, now)
    }
}
