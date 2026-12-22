//! Сессии: старт, продление, пауза, пересадка, поправка минут, завершение и конец по времени.

use rusqlite::{Connection, Row};
use serde::Serialize;
use serde_json::json;

use super::money::{Part, Payment, Way, record};
use super::pcs::{Pc, pc};
use super::prices::{Block, Buy, MAX_MINUTES, quote, tariff_for};
use super::shifts::{open_shift_id, require_shift};
use super::{About, By, Hall, all, cut, log, new_ext_id, one, run, trim};
use crate::billing::{MINUTE, Purchase, Segment, Tariff, charge_for, played_minutes};
use crate::errors::{Error, Result};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub id: i64,
    pub ext_id: String,
    pub pc_id: i64,
    pub pc_name: String,
    pub zone: String,
    pub guest_name: String,
    pub guest_id: Option<i64>,
    pub mode: String,
    pub status: String,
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

struct Session {
    id: i64,
    ext_id: String,
    pc_id: i64,
    pc_name: String,
    zone: String,
    guest_name: String,
    guest_id: Option<i64>,
    mode: String,
    status: String,
    tariff: String,
    started_at: i64,
    ends_at: Option<i64>,
    paused_at: Option<i64>,
    ended_at: Option<i64>,
    planned_minutes: Option<i64>,
    paid: i64,
    charge: Option<i64>,
    refund: i64,
    payment: Payment,
    operator: String,
}

impl Session {
    fn from_row(r: &Row) -> rusqlite::Result<Self> {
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
            operator: r.get("operator")?,
        })
    }

    fn about(&self) -> About {
        About { pc: Some(self.pc_id), session: Some(self.id) }
    }

    /// Деньги гостя с балансом двигаются вместе с балансом, а он ещё не перенесён
    fn ported(self) -> Result<Self> {
        if self.guest_id.is_some() {
            Err(Error::hall("NOT_PORTED", "Сессия гостя с балансом: этой частью занимается сервер на Node.js"))
        } else {
            Ok(self)
        }
    }

    /// С какого момента пойдут добавленные минуты: с конца купленного; на паузе конец сдвинется на её длину
    fn extend_from(&self, ends_at: i64, now: i64) -> i64 {
        (ends_at + self.paused_at.map_or(0, |p| now - p)).max(now)
    }

    /// Чем кончится, если завершить сейчас: на паузе игра закончилась в её начале
    fn settle(&self, c: &Connection, now: i64, tz: i64) -> Result<Settled> {
        let until = self.paused_at.unwrap_or(now);
        let mut segments = segments(c, self.id)?;
        let played = played_minutes(&segments, until);
        let tariff: Tariff = serde_json::from_str(&self.tariff).map_err(|_| Error::hall("BROKEN", "Тариф сессии в базе испорчен"))?;
        let bought = if self.ends_at.is_some() {
            let planned = self.planned_minutes.unwrap_or(0);
            let sold: i64 = c.query_row("SELECT COALESCE(SUM(minutes), 0) FROM session_blocks WHERE session_id = ?1", [self.id], |r| r.get(0))?;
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

struct Settled {
    until: i64,
    played: i64,
    charge: i64,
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
    pub pc_id: i64,
    pub guest_name: &'a str,
    /// Пусто — без лимита, оплата при завершении
    pub buy: Option<Buy>,
    pub payment: Payment,
}

/// Начатый старт: компьютеру отправлено «сними блокировку», денег ещё нет. Дальше — [`Hall::confirm_start`] или
/// [`Hall::cancel_start`]; оба забирают это значение, поэтому дважды подтвердить или принять деньги нельзя
#[must_use = "старт надо подтвердить или отменить, иначе компьютер останется занятым"]
#[derive(Debug)]
pub struct Starting {
    session: i64,
    pc: i64,
    at: i64,
    buy: Option<(Buy, Block)>,
    payment: Payment,
}

impl Starting {
    /// Какому компьютеру отправить новое состояние
    pub fn pc_id(&self) -> i64 {
        self.pc
    }
}

/// Что сделала проверка «раз в секунду»: кого закрыла и кого не смогла (остальным это не мешает)
#[derive(Debug, Default)]
pub struct Ticked {
    pub closed: Vec<SessionView>,
    pub failed: Vec<(i64, Error)>,
}

fn segments(c: &Connection, id: i64) -> Result<Vec<Segment>> {
    all(c, "SELECT from_ms, to_ms FROM session_segments WHERE session_id = ?1 ORDER BY id", [id], |r| Ok(Segment { from: r.get(0)?, to: r.get(1)? }))
}

fn session(c: &Connection, id: i64) -> Result<Session> {
    one(c, "SELECT * FROM sessions WHERE id = ?1", [id], Session::from_row)?.ok_or_else(|| Error::hall("NOT_FOUND", "Сессия не найдена"))
}

fn running(c: &Connection, id: i64) -> Result<Session> {
    let s = session(c, id)?;
    if s.status == "active" || s.status == "paused" { Ok(s) } else { Err(Error::hall("NOT_ACTIVE", "Сессия уже завершена")) }
}

/// На компьютере кто-то сидит (или вот-вот сядет)
pub(super) fn open_on(c: &Connection, pc: i64) -> Result<bool> {
    Ok(one(c, "SELECT 1 FROM sessions WHERE pc_id = ?1 AND status IN ('starting', 'active', 'paused')", [pc], |_| Ok(()))?.is_some())
}

/// Компьютер свободен: в зале, не на обслуживании, без сессии
fn free_pc(c: &Connection, id: i64) -> Result<Pc> {
    let pc = pc(c, id)?;
    if pc.service {
        return Err(Error::hall("PC_SERVICE", format!("«{}» на обслуживании", pc.name)));
    }
    if open_on(c, pc.id)? {
        return Err(Error::hall("PC_BUSY", format!("«{}» уже занят", pc.name)));
    }
    Ok(pc)
}

fn view(c: &Connection, id: i64, now: i64) -> Result<SessionView> {
    let s = session(c, id)?;
    let played_minutes = played_minutes(&segments(c, id)?, s.ended_at.unwrap_or(now));
    let open = matches!(s.status.as_str(), "starting" | "active" | "paused");
    Ok(SessionView {
        remaining_ms: s.ends_at.filter(|_| open).map(|end| (end - s.paused_at.unwrap_or(now)).max(0)),
        by_guest: s.operator == "гость",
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

fn mismatch(paid: i64, amount: i64) -> Error {
    Error::hall("PAYMENT_MISMATCH", format!("Оплата {paid} не равна сумме {amount}"))
}

fn unlimited() -> Error {
    Error::hall("UNLIMITED", "Сессия без лимита — продлевать нечего")
}

/// Смена, в которую пойдут деньги: нужна, когда они проходят через кассу
fn shift_for(c: &Connection, through_drawer: bool) -> Result<Option<i64>> {
    if through_drawer { require_shift(c).map(Some) } else { open_shift_id(c) }
}

fn add_block(c: &Connection, session: i64, buy: Buy, b: &Block, p: &Payment, now: i64) -> Result<()> {
    run(
        c,
        "INSERT INTO session_blocks (session_id, kind, title, minutes, amount, cash, card, other, balance, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        (session, buy.mode(), &b.title, b.minutes, b.amount, p.cash, p.card, p.other, p.balance, now),
    )?;
    Ok(())
}

fn close_segment(c: &Connection, session: i64, at: i64) -> Result<()> {
    run(c, "UPDATE session_segments SET to_ms = ?1 WHERE session_id = ?2 AND to_ms IS NULL", (at, session))?;
    Ok(())
}

/// Время вышло: закрыть по времени окончания, даже если касса заметила позже
fn expire(c: &Connection, by: By, id: i64) -> Result<(SessionView, Vec<i64>)> {
    let s = session(c, id)?.ported()?;
    close_segment(c, id, s.ends_at.unwrap_or(by.now))?;
    run(c, "UPDATE sessions SET status = 'done', ended_at = ends_at, charge = paid WHERE id = ?1", [id])?;
    log(c, By { operator: "", ..by }, "session.expire", s.about(), &json!({}))?;
    Ok((view(c, id, by.now)?, vec![s.pc_id]))
}

impl Hall {
    /// Первая половина старта: всё проверить и занять компьютер. Время и деньги — после его ответа
    pub fn begin_start(&mut self, by: By, i: &Start, online: bool) -> Result<Starting> {
        let tz = self.tz;
        self.write(|c| {
            let pc = free_pc(c, i.pc_id)?;
            if !online {
                return Err(Error::hall("PC_OFFLINE", format!("«{}» не на связи", pc.name)));
            }
            i.payment.check()?;
            shift_for(c, i.payment.drawer() > 0 || i.buy.is_none())?;
            let tariff = tariff_for(c, &pc.zone)?;
            let block = i.buy.map(|b| quote(c, &pc.zone, b, by.now, by.now, tz)).transpose()?;
            let paid = i.payment.total();
            match &block {
                Some(b) if paid != b.amount => return Err(mismatch(paid, b.amount)),
                None if paid != 0 => return Err(Error::hall("PAYMENT_MISMATCH", "Без лимита оплата принимается при завершении")),
                _ => {}
            }
            run(
                c,
                "INSERT INTO sessions (ext_id, pc_id, pc_name, zone, guest_name, mode, status, tariff, started_at, ends_at, planned_minutes, operator)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'starting', ?7, ?8, ?9, ?10, ?11)",
                (
                    new_ext_id(),
                    pc.id,
                    &pc.name,
                    &pc.zone,
                    cut(trim(i.guest_name), 80),
                    i.buy.map_or("unlimited", Buy::mode),
                    json!(tariff).to_string(),
                    by.now,
                    block.as_ref().map(|b| by.now + b.minutes * MINUTE),
                    block.as_ref().map(|b| b.minutes),
                    by.operator,
                ),
            )?;
            Ok((Starting { session: c.last_insert_rowid(), pc: pc.id, at: by.now, buy: i.buy.zip(block), payment: i.payment }, vec![pc.id]))
        })
    }

    /// Компьютер ответил: время пошло (с начала старта), деньги — в ту смену, что открыта сейчас.
    /// Не получилось — старт отменён, компьютер снова свободен
    pub fn confirm_start(&mut self, by: By, start: Starting) -> Result<SessionView> {
        let out = self.write(|c| {
            let Starting { session: id, pc, at, ref buy, ref payment } = start;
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
                record(c, shift, id, payment, By { now: at, ..by }, Way::Sale)?;
            }
            let data =
                json!({ "mode": buy.as_ref().map_or("unlimited", |(b, _)| b.mode()), "minutes": buy.as_ref().map(|(_, b)| b.minutes), "amount": amount });
            log(c, by, "session.start", About { pc: Some(pc), session: Some(id) }, &data)?;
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
    pub fn extend_session(&mut self, by: By, id: i64, buy: Buy, p: &Payment) -> Result<SessionView> {
        let tz = self.tz;
        self.write(|c| {
            let s = running(c, id)?.ported()?;
            let ends_at = s.ends_at.ok_or_else(unlimited)?;
            p.check()?;
            let shift = shift_for(c, p.drawer() > 0)?;
            let b = quote(c, &s.zone, buy, s.extend_from(ends_at, by.now), by.now, tz)?;
            if p.total() != b.amount {
                return Err(mismatch(p.total(), b.amount));
            }
            if s.planned_minutes.unwrap_or(0) + b.minutes > MAX_MINUTES {
                return Err(Error::hall("VALIDATION", "Сессия — не длиннее 3 суток"));
            }
            run(
                c,
                "UPDATE sessions SET ends_at = ends_at + ?1, planned_minutes = planned_minutes + ?2, paid = paid + ?3,
                 cash = cash + ?4, card = card + ?5, other = other + ?6, balance = balance + ?7 WHERE id = ?8",
                (b.minutes * MINUTE, b.minutes, b.amount, p.cash, p.card, p.other, p.balance, id),
            )?;
            add_block(c, id, buy, &b, p, by.now)?;
            if let Some(shift) = shift {
                record(c, shift, id, p, by, Way::Sale)?;
            }
            log(c, by, "session.extend", s.about(), &json!({ "minutes": b.minutes, "amount": b.amount }))?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Сколько минут и денег в продлении — до оплаты
    pub fn quote_extend(&self, id: i64, buy: Buy, now: i64) -> Result<Block> {
        let c = self.read();
        let s = running(c, id)?.ported()?;
        quote(c, &s.zone, buy, s.extend_from(s.ends_at.ok_or_else(unlimited)?, now), now, self.tz)
    }

    /// Пауза. `at` — с какого момента: пропал свет — с потери связи, а не когда заметил кассир. Не раньше начала отрезка
    pub fn pause_session(&mut self, by: By, id: i64, at: Option<i64>) -> Result<SessionView> {
        self.write(|c| {
            let s = running(c, id)?;
            if s.status == "paused" {
                return Ok((view(c, id, by.now)?, vec![]));
            }
            let start: Option<i64> = one(c, "SELECT from_ms FROM session_segments WHERE session_id = ?1 AND to_ms IS NULL", [id], |r| r.get(0))?;
            let from = at.unwrap_or(by.now).max(start.unwrap_or(by.now)).min(by.now);
            run(c, "UPDATE sessions SET status = 'paused', paused_at = ?1 WHERE id = ?2", (from, id))?;
            close_segment(c, id, from)?;
            let data = if from < by.now { json!({ "from": from, "backMinutes": (by.now - from + MINUTE / 2) / MINUTE }) } else { json!({}) };
            log(c, by, "session.pause", s.about(), &data)?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Продолжить: конец сдвигается на длину паузы
    pub fn resume_session(&mut self, by: By, id: i64) -> Result<SessionView> {
        self.write(|c| {
            let s = running(c, id)?;
            let Some(paused_at) = s.paused_at.filter(|_| s.status == "paused") else {
                return Ok((view(c, id, by.now)?, vec![]));
            };
            run(c, "UPDATE sessions SET status = 'active', paused_at = NULL, ends_at = ends_at + ?1 WHERE id = ?2", (by.now - paused_at, id))?;
            run(c, "INSERT INTO session_segments (session_id, from_ms) VALUES (?1, ?2)", (id, by.now))?;
            log(c, by, "session.resume", s.about(), &json!({}))?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Пересадить на другой компьютер той же зоны: время и деньги — как были
    pub fn move_session(&mut self, by: By, id: i64, to: i64, online: bool) -> Result<SessionView> {
        self.write(|c| {
            let s = running(c, id)?;
            let to = pc(c, to)?;
            if to.id == s.pc_id {
                return Ok((view(c, id, by.now)?, vec![]));
            }
            if to.zone != s.zone {
                return Err(Error::hall("WRONG_ZONE", "Пересадка — в пределах одной зоны. В другую зону: завершите сессию и начните новую"));
            }
            let to = free_pc(c, to.id)?;
            if !online {
                return Err(Error::hall("PC_OFFLINE", format!("«{}» не на связи", to.name)));
            }
            run(c, "UPDATE sessions SET pc_id = ?1, pc_name = ?2 WHERE id = ?3", (to.id, &to.name, id))?;
            log(c, by, "session.move", About { pc: Some(to.id), session: Some(id) }, &json!({ "from": s.pc_id }))?;
            Ok((view(c, id, by.now)?, vec![to.id, s.pc_id]))
        })
    }

    /// Бесплатное время (плюс) или штраф (минус): сдвигает конец, деньги не двигает. Причина — в журнал
    pub fn adjust_session(&mut self, by: By, id: i64, minutes: i64, reason: &str) -> Result<SessionView> {
        self.write(|c| {
            let s = running(c, id)?;
            let reason = trim(reason);
            if minutes == 0 || !(-240..=240).contains(&minutes) {
                return Err(Error::hall("VALIDATION", "Минуты — целое число от 1 до 240, со знаком минус для штрафа"));
            }
            if reason.is_empty() {
                return Err(Error::hall("VALIDATION", "Укажите причину — она запишется в журнал"));
            }
            let ends_at = s.ends_at.ok_or_else(|| Error::hall("UNLIMITED", "У сессии без лимита нет конца — менять нечего"))?;
            let left = ends_at - s.paused_at.unwrap_or(by.now);
            if minutes < 0 && -minutes * MINUTE > left {
                return Err(Error::hall("VALIDATION", format!("Осталось {} мин — больше не снять", left.div_euclid(MINUTE))));
            }
            if s.planned_minutes.unwrap_or(0) + minutes > MAX_MINUTES {
                return Err(Error::hall("VALIDATION", "Сессия — не длиннее 3 суток"));
            }
            run(c, "UPDATE sessions SET ends_at = ends_at + ?1, planned_minutes = planned_minutes + ?2 WHERE id = ?3", (minutes * MINUTE, minutes, id))?;
            let kind = if minutes > 0 { "session.free" } else { "session.fine" };
            log(c, by, kind, s.about(), &json!({ "minutes": minutes, "reason": reason, "guest": s.guest_name }))?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Завершить. Сыграно не всё — разница возвращается: сначала способом `refund_to`, потом остальными. Без лимита —
    /// оплата сейчас
    pub fn stop_session(&mut self, by: By, id: i64, p: &Payment, refund_to: Option<Part>) -> Result<SessionView> {
        let tz = self.tz;
        self.write(|c| {
            let s = running(c, id)?.ported()?;
            let done = s.settle(c, by.now, tz)?;
            if refund_to == Some(Part::Balance) {
                return Err(Error::hall("VALIDATION", "Вернуть на баланс можно только гостю с аккаунтом"));
            }
            let limited = s.ends_at.is_some();
            let (parts, refund, moved, way) = if limited {
                let mut left = s.payment;
                let refund = s.paid - done.charge;
                let back = left.take(refund, refund_to.into_iter().chain(Part::DRAWER));
                (left, refund, back, Way::Refund)
            } else {
                p.check()?;
                if p.total() != done.charge {
                    return Err(mismatch(p.total(), done.charge));
                }
                (*p, 0, *p, Way::Sale)
            };
            let shift = shift_for(c, moved.drawer() > 0)?;
            close_segment(c, id, done.until)?;
            if let Some(shift) = shift {
                record(c, shift, id, &moved, by, way)?;
            }
            run(
                c,
                "UPDATE sessions SET status = 'done', ended_at = ?1, paused_at = NULL, charge = ?2, refund = ?3, cash = ?4, card = ?5, other = ?6, balance = ?7 WHERE id = ?8",
                (done.until, done.charge, refund, parts.cash, parts.card, parts.other, parts.balance, id),
            )?;
            log(c, by, "session.stop", s.about(), &json!({ "charge": done.charge, "refund": refund }))?;
            Ok((view(c, id, by.now)?, vec![s.pc_id]))
        })
    }

    /// Что будет, если завершить прямо сейчас
    pub fn preview_stop(&self, id: i64, now: i64) -> Result<StopPreview> {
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

    /// Раз в секунду: купленное время вышло — сессия закрывается. Каждая — своей записью: застряла одна, остальные закроются
    pub fn tick(&mut self, now: i64) -> Result<Ticked> {
        let due: Vec<i64> = all(self.read(), "SELECT id FROM sessions WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?1", [now], |r| r.get(0))?;
        let mut out = Ticked::default();
        for id in due {
            match self.write(|c| expire(c, By { now, operator: "" }, id)) {
                Ok(v) => out.closed.push(v),
                Err(e) => out.failed.push((id, e)),
            }
        }
        Ok(out)
    }

    pub fn session(&self, id: i64, now: i64) -> Result<SessionView> {
        view(self.read(), id, now)
    }
}
