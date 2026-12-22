//! Баланс гостя: пополнение, выдача, долг, бонусы. Каждое движение хранит баланс после себя; в минус баланс не уходит.
//!
//! Бонус — подаренная часть баланса: тратится на время первым, деньгами не выдаётся и сгорает вместе с выданными деньгами.

use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::guests::{GuestView, guest, referral_of};
use super::money::{Of, Part, Payment, Way, grouped, record};
use super::rules::{bonus_for, check_min_topup, guest_rules, referral_rules};
use super::shifts::{open_shift_id, require_shift};
use super::{About, By, Hall, all, cut, log, new_ext_id, one, run};
use crate::errors::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Topup,
    Payout,
    Spend,
    Return,
    Import,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Topup => "topup",
            Self::Payout => "payout",
            Self::Spend => "spend",
            Self::Return => "return",
            Self::Import => "import",
        }
    }
}

/// Подробности движения
#[derive(Default, Clone, Copy)]
pub(super) struct Entry<'a> {
    /// Номер для сайта; пусто — новый случайный
    pub ext_id: Option<&'a str>,
    /// Сколько из суммы — бонус, с тем же знаком
    pub bonus: i64,
    pub money: Payment,
    pub shift: Option<i64>,
    pub session: Option<i64>,
    pub note: &'a str,
    /// Сайту об этом знать не нужно: долг и подарки деньгами не были
    pub quiet: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpView {
    pub id: i64,
    pub at: i64,
    pub kind: String,
    pub amount: i64,
    pub bonus: i64,
    pub cash: i64,
    pub card: i64,
    pub other: i64,
    pub balance_after: i64,
    pub operator: String,
    pub note: String,
}

/// Движение по балансу — внутри записи того, кто двигает деньги. Возвращает номер движения
pub(super) fn post(c: &Connection, by: By, id: i64, kind: Kind, amount: i64, e: &Entry) -> Result<i64> {
    if amount == 0 {
        return Err(Error::hall("VALIDATION", "Сумма — целое число сумов, не ноль"));
    }
    let g = guest(c, id, by.now)?;
    let (balance, bonus) = (g.balance + amount, g.bonus + e.bonus);
    if balance < 0 {
        return Err(Error::hall("NO_BALANCE", format!("На балансе {} сум — не хватает {}", g.balance, -balance)));
    }
    // Бонус меняется в ту же сторону, что и баланс, и не выходит за него
    if e.bonus.signum() * amount.signum() < 0 || e.bonus.abs() > amount.abs() || !(0..=balance).contains(&bonus) {
        return Err(Error::hall("VALIDATION", "Бонус посчитан неверно"));
    }
    run(c, "UPDATE guests SET balance = ?1, bonus = ?2 WHERE id = ?3", (balance, bonus, id))?;
    let made;
    let ext_id = if let Some(x) = e.ext_id {
        x
    } else {
        made = new_ext_id();
        &made
    };
    run(
        c,
        "INSERT INTO guest_ops (ext_id, guest_id, at, kind, amount, bonus, cash, card, other, balance_after, shift_id, session_id, operator, note, synced_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        rusqlite::params![
            ext_id,
            id,
            by.now,
            kind.name(),
            amount,
            e.bonus,
            e.money.cash,
            e.money.card,
            e.money.other,
            balance,
            e.shift,
            e.session,
            by.operator,
            cut(e.note, 200),
            e.quiet.then_some(by.now),
        ],
    )?;
    Ok(c.last_insert_rowid())
}

pub(super) fn ops(c: &Connection, id: i64, limit: i64) -> Result<Vec<OpView>> {
    let sql =
        "SELECT id, at, kind, amount, bonus, cash, card, other, balance_after, operator, note FROM guest_ops WHERE guest_id = ?1 ORDER BY id DESC LIMIT ?2";
    all(c, sql, (id, limit), |r| {
        Ok(OpView {
            id: r.get(0)?,
            at: r.get(1)?,
            kind: r.get(2)?,
            amount: r.get(3)?,
            bonus: r.get(4)?,
            cash: r.get(5)?,
            card: r.get(6)?,
            other: r.get(7)?,
            balance_after: r.get(8)?,
            operator: r.get(9)?,
            note: r.get(10)?,
        })
    })
}

/// Списать за время: бонус уходит первым, поэтому свои деньги гостя лежат дольше. Сколько ушло бонусом — помнит сессия
pub(super) fn spend(c: &Connection, by: By, id: i64, session: i64, shift: Option<i64>, amount: i64, note: &str) -> Result<()> {
    let bonus = guest(c, id, by.now)?.bonus.min(amount);
    post(c, by, id, Kind::Spend, -amount, &Entry { bonus: -bonus, shift, session: Some(session), note, ..Entry::default() })?;
    if bonus > 0 {
        run(c, "UPDATE sessions SET bonus = bonus + ?1 WHERE id = ?2", (bonus, session))?;
    }
    Ok(())
}

/// Дать в долг с момента `at`: сумма ложится на баланс, долг растёт на столько же. Деньги не двигаются
pub(super) fn lend(c: &Connection, by: By, at: i64, id: i64, amount: i64, pc: Option<i64>) -> Result<()> {
    if amount <= 0 {
        return Err(Error::hall("VALIDATION", "Сумма долга — целое число сумов"));
    }
    let g = guest(c, id, by.now)?;
    if amount > g.available_credit() {
        return Err(Error::hall("CREDIT_LIMIT", "Выше лимита долга для этого гостя"));
    }
    post(c, By { now: at, ..by }, id, Kind::Topup, amount, &Entry { note: "В долг (постоплата)", quiet: true, ..Entry::default() })?;
    run(c, "UPDATE guests SET debt = debt + ?1 WHERE id = ?2", (amount, id))?;
    log(c, by, "guest.lend", About { pc, session: None }, &json!({ "guest": g.name, "amount": amount, "debt": g.debt + amount }))
}

/// После игры и пополнения долг гасится деньгами с баланса; бонус его не гасит
pub(super) fn settle_debt(c: &Connection, by: By, id: i64) -> Result<()> {
    let g = guest(c, id, by.now)?;
    let pay = g.debt.min(g.money());
    if pay <= 0 {
        return Ok(());
    }
    post(c, by, id, Kind::Spend, -pay, &Entry { note: "Погашение долга", quiet: true, ..Entry::default() })?;
    run(c, "UPDATE guests SET debt = debt - ?1 WHERE id = ?2", (pay, id))?;
    log(c, by, "guest.debt", About::default(), &json!({ "guest": g.name, "paid": pay, "left": g.debt - pay }))
}

/// Первое пополнение друга от минимума: бонус обоим
fn pay_referral(c: &Connection, by: By, friend: i64, amount: i64) -> Result<()> {
    let rules = referral_rules(c)?;
    if rules.inviter_bonus <= 0 && rules.friend_bonus <= 0 {
        return Ok(());
    }
    let (Some(referrer), false) = referral_of(c, friend, by.now)? else { return Ok(()) };
    if amount < rules.min_topup {
        return Ok(());
    }
    let (friend, inviter) = (guest(c, friend, by.now)?, guest(c, referrer, by.now)?);
    run(c, "UPDATE guests SET referral_paid_at = ?1 WHERE id = ?2", (by.now, friend.id))?;
    let by = By { operator: "", ..by };
    let gift = |to: &GuestView, n: i64, note: &str| {
        if n > 0 { post(c, by, to.id, Kind::Topup, n, &Entry { bonus: n, note, quiet: true, ..Entry::default() }).map(drop) } else { Ok(()) }
    };
    // Закрытому аккаунту бонус не начисляется
    let inviter_bonus = if inviter.active { rules.inviter_bonus } else { 0 };
    gift(&inviter, inviter_bonus, &format!("Бонус за друга: {}", friend.name))?;
    gift(&friend, rules.friend_bonus, &format!("Бонус за друга: пригласил {}", inviter.name))?;
    let data = json!({ "friend": friend.name, "inviter": inviter.name, "inviterBonus": inviter_bonus, "friendBonus": rules.friend_bonus });
    log(c, by, "guest.referral", About::default(), &data)
}

/// Сколько бонуса сгорает, если гость забирает `amount` из `cashable` своих денег: та же доля, вверх — чтобы выдача
/// мелкими частями её не обходила
fn burned(bonus: i64, amount: i64, cashable: i64) -> i64 {
    if cashable <= 0 { 0 } else { (bonus * amount + cashable - 1).div_euclid(cashable).min(bonus) }
}

/// Заявка на онлайн-пополнение, выданная сайтом
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineTopup {
    /// Номер заявки на сайте
    pub id: i64,
    pub guest_id: i64,
    pub amount: i64,
    pub pay_url: String,
    pub status: String,
    pub test: bool,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineTopupView {
    pub id: i64,
    pub guest_id: i64,
    pub guest_name: String,
    pub amount: i64,
    pub pay_url: String,
    pub status: String,
    pub test: bool,
    pub expires_at: Option<i64>,
    pub created_at: i64,
    pub applied: bool,
    pub balance: i64,
}

struct Paid {
    guest: i64,
    amount: i64,
    applied: bool,
}

fn paid_row(r: &Row) -> rusqlite::Result<Paid> {
    Ok(Paid { guest: r.get(0)?, amount: r.get(1)?, applied: r.get(2)? })
}

/// Оплата с сайта — на баланс, один раз. Смена не нужна; открыта — пополнение видно в ней как «прочее»
fn apply_online(c: &Connection, now: i64, site_id: i64, id: i64, amount: i64) -> Result<bool> {
    let ext_id = format!("online-{site_id}");
    if one(c, "SELECT 1 FROM guest_ops WHERE ext_id = ?1", [&ext_id], |_| Ok(()))?.is_some() {
        return Ok(false);
    }
    let by = By { now, operator: "онлайн" };
    let g = guest(c, id, now)?;
    if amount <= 0 {
        return Err(Error::hall("VALIDATION", "Сумма онлайн-пополнения — целое число сумов"));
    }
    let shift = open_shift_id(c)?;
    let money = Payment { other: amount, ..Payment::default() };
    let bonus = bonus_for(c, (amount - g.debt).max(0))?;
    let op = post(c, by, id, Kind::Topup, amount + bonus, &Entry { ext_id: Some(&ext_id), bonus, money, shift, note: "Онлайн-оплата", ..Entry::default() })?;
    if let Some(shift) = shift {
        record(c, shift, Of::Guest(op), &money, by, Way::Sale)?;
    }
    log(c, By { operator: "", ..by }, "guest.online", About::default(), &json!({ "guest": g.name, "amount": amount, "bonus": bonus }))?;
    pay_referral(c, by, id, amount)?;
    settle_debt(c, by, id)?;
    Ok(true)
}

impl Hall {
    /// Пополнение на кассе. Бонус считает касса по правилам клуба; с денег, которыми гасится долг, бонуса нет
    pub fn top_up(&mut self, by: By, id: i64, p: &Payment, note: &str, confirmed: bool) -> Result<GuestView> {
        self.write(|c| {
            let g = guest(c, id, by.now)?;
            if !g.active {
                return Err(Error::hall("GUEST_OFF", format!("Аккаунт гостя «{}» закрыт", g.name)));
            }
            Payment { balance: 0, ..*p }.check(None)?;
            let amount = p.drawer();
            if amount <= 0 || p.balance != 0 {
                return Err(Error::hall("VALIDATION", "Укажите сумму пополнения — наличными или картой"));
            }
            check_min_topup(c, amount)?;
            // Крупная сумма — защита от лишнего нуля
            let big = guest_rules(c)?.confirm_topup;
            if big > 0 && amount >= big && !confirmed {
                return Err(Error::hall("CONFIRM_LARGE", format!("Сумма {} сум крупная — подтвердите пополнение", grouped(amount, ' '))));
            }
            let shift = require_shift(c)?;
            let bonus = bonus_for(c, (amount - g.debt).max(0))?;
            let op = post(c, by, id, Kind::Topup, amount + bonus, &Entry { bonus, money: *p, shift: Some(shift), note, ..Entry::default() })?;
            record(c, shift, Of::Guest(op), p, by, Way::Sale)?;
            log(c, by, "guest.topup", About::default(), &json!({ "guest": g.name, "amount": amount, "bonus": bonus }))?;
            pay_referral(c, by, id, amount)?;
            settle_debt(c, by, id)?;
            Ok((guest(c, id, by.now)?, vec![]))
        })
    }

    /// Выдать остаток деньгами: только то, что гость положил сам. Бонус сгорает в той же доле, иначе пополнить, забрать
    /// обратно и оставить бонус себе можно было бы по кругу
    pub fn pay_out(&mut self, by: By, id: i64, amount: i64, method: Part, note: &str) -> Result<GuestView> {
        self.write(|c| {
            let g = guest(c, id, by.now)?;
            if amount <= 0 {
                return Err(Error::hall("VALIDATION", "Укажите сумму выдачи"));
            }
            let cashable = (g.money() - g.debt).max(0);
            if amount > cashable {
                return Err(Error::hall(
                    "NO_BALANCE",
                    if g.bonus > 0 {
                        format!("Выдать можно до {cashable} сум: бонус {} сум деньгами не выдаётся", g.bonus)
                    } else {
                        format!("На балансе {} сум — выдать {amount} нельзя", g.balance)
                    },
                ));
            }
            let burned = burned(g.bonus, amount, cashable);
            let shift = require_shift(c)?;
            let mut money = Payment::default();
            *money.get_mut(method) = amount;
            let op = post(c, by, id, Kind::Payout, -(amount + burned), &Entry { bonus: -burned, money, shift: Some(shift), note, ..Entry::default() })?;
            record(c, shift, Of::Guest(op), &money, by, Way::Refund)?;
            log(c, by, "guest.payout", About::default(), &json!({ "guest": g.name, "amount": amount, "burned": burned }))?;
            Ok((guest(c, id, by.now)?, vec![]))
        })
    }

    /// Дать гостю в долг; без суммы — всё, что доступно
    pub fn lend(&mut self, by: By, id: i64, amount: Option<i64>) -> Result<GuestView> {
        self.write(|c| {
            let g = guest(c, id, by.now)?;
            let available = g.available_credit();
            if available <= 0 {
                let why = if g.credit_limit > 0 {
                    "Лимит долга исчерпан — гость сначала гасит долг"
                } else {
                    "Этому гостю не открыт долг (постоплата)"
                };
                return Err(Error::hall("CREDIT_LIMIT", why));
            }
            lend(c, by, by.now, id, amount.unwrap_or(available), None)?;
            Ok((guest(c, id, by.now)?, vec![]))
        })
    }

    /// Запомнить заявку на онлайн-оплату: по ней касса зачислит деньги, когда сайт скажет, что оплачено
    pub fn save_online(&mut self, by: By, t: &OnlineTopup) -> Result<()> {
        self.write(|c| {
            run(
                c,
                "INSERT INTO online_topups (id, guest_id, amount, pay_url, status, test, expires_at, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT (id) DO UPDATE SET status = excluded.status",
                (t.id, t.guest_id, t.amount, cut(&t.pay_url, 1000), &t.status, t.test, t.expires_at, by.now, by.operator),
            )?;
            Ok(((), vec![]))
        })
    }

    /// Сайт сообщил состояние заявки; оплачено — деньги на баланс. Возвращает, зачислено ли сейчас
    pub fn update_online(&mut self, now: i64, id: i64, status: &str) -> Result<bool> {
        self.write(|c| {
            let Some(t) = one(c, "SELECT guest_id, amount, applied_at IS NOT NULL FROM online_topups WHERE id = ?1", [id], paid_row)? else {
                return Ok((false, vec![]));
            };
            run(c, "UPDATE online_topups SET status = ?1 WHERE id = ?2", (status, id))?;
            if status != "paid" || t.applied {
                return Ok((false, vec![]));
            }
            let credited = apply_online(c, now, id, t.guest, t.amount)?;
            run(c, "UPDATE online_topups SET applied_at = ?1 WHERE id = ?2", (now, id))?;
            Ok((credited, vec![]))
        })
    }

    pub fn online(&self, id: i64, now: i64) -> Result<OnlineTopupView> {
        let c = self.read();
        let sql = "SELECT id, guest_id, amount, pay_url, status, test, expires_at, created_at, applied_at IS NOT NULL FROM online_topups WHERE id = ?1";
        let mut t = one(c, sql, [id], |r| {
            Ok(OnlineTopupView {
                id: r.get(0)?,
                guest_id: r.get(1)?,
                guest_name: String::new(),
                amount: r.get(2)?,
                pay_url: r.get(3)?,
                status: r.get(4)?,
                test: r.get(5)?,
                expires_at: r.get(6)?,
                created_at: r.get(7)?,
                applied: r.get(8)?,
                balance: 0,
            })
        })?
        .ok_or_else(|| Error::hall("NOT_FOUND", "Онлайн-пополнение не найдено"))?;
        let g = guest(c, t.guest_id, now)?;
        (t.guest_name, t.balance) = (g.name, g.balance);
        Ok(t)
    }

    /// Заявки, которые ещё не оплачены и не закрыты
    pub fn waiting_online(&self) -> Result<Vec<i64>> {
        all(self.read(), "SELECT id FROM online_topups WHERE applied_at IS NULL AND status = 'pending' ORDER BY id", [], |r| r.get(0))
    }
}
