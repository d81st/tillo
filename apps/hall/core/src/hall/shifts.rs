//! Смена: наличные на начало, инкассация, сдача и сколько должно лежать в кассе.

use std::collections::HashMap;

use rusqlite::Connection;
use serde::Serialize;
use serde_json::json;

use super::{About, By, Hall, all, cut, log, new_ext_id, one, run, trim};
use crate::errors::{Error, Result};

/// Деньги одним способом: продажи, возвраты (без минуса) и итог
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Flow {
    pub sales: i64,
    pub refunds: i64,
    pub net: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CashOut {
    pub at: i64,
    pub amount: i64,
    pub note: String,
    pub operator: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct BarTotal {
    pub count: i64,
    pub total: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftView {
    pub id: i64,
    pub status: String,
    pub opened_at: i64,
    pub opened_by: String,
    pub cash_start: i64,
    pub closed_at: Option<i64>,
    pub closed_by: Option<String>,
    pub cash_counted: Option<i64>,
    pub note: String,
    pub cash: Flow,
    pub card: Flow,
    pub other: Flow,
    /// Забрали из кассы за смену: всего и по одной
    pub collected: i64,
    pub collections: Vec<CashOut>,
    /// Сколько наличных должно лежать в кассе
    pub cash_expected: i64,
    /// Пересчитано минус должно быть; смена открыта — пусто
    pub discrepancy: Option<i64>,
    pub sessions_started: i64,
    pub topups: i64,
    pub payouts: i64,
    pub from_balance: i64,
    pub bonuses: i64,
    pub bar: BarTotal,
}

pub(super) fn open_shift_id(c: &Connection) -> Result<Option<i64>> {
    one(c, "SELECT id FROM shifts WHERE status = 'open'", [], |r| r.get(0))
}

pub(super) fn require_shift(c: &Connection) -> Result<i64> {
    open_shift_id(c)?.ok_or_else(|| Error::hall("NO_SHIFT", "Сначала откройте смену"))
}

fn view(c: &Connection, id: i64) -> Result<ShiftView> {
    let sums: HashMap<(String, String), i64> =
        all(c, "SELECT method, kind, SUM(amount) FROM money WHERE shift_id = ?1 GROUP BY method, kind", [id], |r| Ok(((r.get(0)?, r.get(1)?), r.get(2)?)))?
            .into_iter()
            .collect();
    let flow = |method: &str| {
        let sum = |kind: &str| sums.get(&(method.to_owned(), kind.to_owned())).copied().unwrap_or(0);
        let (sales, refunds) = (sum("sale"), -sum("refund"));
        Flow { sales, refunds, net: sales - refunds }
    };
    let ops: HashMap<String, (i64, i64)> =
        all(c, "SELECT kind, SUM(amount), SUM(bonus) FROM guest_ops WHERE shift_id = ?1 GROUP BY kind", [id], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
            .into_iter()
            .collect();
    let op = |kind: &str| ops.get(kind).copied().unwrap_or((0, 0));
    let (topups, bonuses) = op("topup");
    let collections = all(c, "SELECT at, amount, note, operator FROM cash_out WHERE shift_id = ?1 ORDER BY id", [id], |r| {
        Ok(CashOut { at: r.get(0)?, amount: r.get(1)?, note: r.get(2)?, operator: r.get(3)? })
    })?;
    let collected = collections.iter().map(|x| x.amount).sum();
    let cash = flow("cash");
    let bar = c.query_row("SELECT COUNT(*), COALESCE(SUM(total), 0) FROM bar_sales WHERE shift_id = ?1", [id], |r| {
        Ok(BarTotal { count: r.get(0)?, total: r.get(1)? })
    })?;
    let sessions_started = c.query_row("SELECT COUNT(*) FROM sessions WHERE shift_id = ?1 AND status <> 'cancelled'", [id], |r| r.get(0))?;
    one(c, "SELECT status, opened_at, opened_by, cash_start, closed_at, closed_by, cash_counted, note FROM shifts WHERE id = ?1", [id], |r| {
        let cash_start: i64 = r.get(3)?;
        let cash_counted: Option<i64> = r.get(6)?;
        let cash_expected = cash_start + cash.net - collected;
        Ok(ShiftView {
            id,
            status: r.get(0)?,
            opened_at: r.get(1)?,
            opened_by: r.get(2)?,
            cash_start,
            closed_at: r.get(4)?,
            closed_by: r.get(5)?,
            cash_counted,
            note: r.get(7)?,
            cash,
            card: flow("card"),
            other: flow("other"),
            collected,
            collections,
            cash_expected,
            discrepancy: cash_counted.map(|n| n - cash_expected),
            sessions_started,
            // Принято на баланс — только деньги; бонус сверху считается отдельно
            topups: topups - bonuses,
            payouts: -op("payout").0,
            from_balance: -(op("spend").0 + op("return").0),
            bonuses,
            bar,
        })
    })?
    .ok_or_else(|| Error::hall("NOT_FOUND", "Смена не найдена"))
}

/// Сумма для человека: «12 000», пробел неразрывный — как у `toLocaleString('ru-RU')`
fn grouped(n: i64) -> String {
    let d = n.to_string();
    let mut out = String::new();
    for (i, ch) in d.chars().enumerate() {
        if i > 0 && (d.len() - i).is_multiple_of(3) {
            out.push('\u{a0}');
        }
        out.push(ch);
    }
    out
}

impl Hall {
    pub fn open_shift(&mut self, by: By, cash_start: i64) -> Result<ShiftView> {
        self.write(|c| {
            if cash_start < 0 {
                return Err(Error::hall("VALIDATION", "Наличные на начало смены — целое неотрицательное число"));
            }
            if open_shift_id(c)?.is_some() {
                return Err(Error::hall("SHIFT_OPEN", "Смена уже открыта"));
            }
            run(
                c,
                "INSERT INTO shifts (ext_id, status, opened_at, opened_by, cash_start) VALUES (?1, 'open', ?2, ?3, ?4)",
                (new_ext_id(), by.now, by.operator, cash_start),
            )?;
            let id = c.last_insert_rowid();
            log(c, by, "shift.open", About::default(), &json!({ "cashStart": cash_start }))?;
            Ok((view(c, id)?, vec![]))
        })
    }

    /// Забрать наличные посреди смены — не больше, чем должно лежать. `hide_money` — отказ не называет, сколько в кассе
    pub fn collect_cash(&mut self, by: By, amount: i64, note: &str, hide_money: bool) -> Result<ShiftView> {
        self.write(|c| {
            if amount < 1 {
                return Err(Error::hall("VALIDATION", "Сумма — целое число больше нуля"));
            }
            let id = require_shift(c)?;
            let expected = view(c, id)?.cash_expected;
            if amount > expected {
                return Err(Error::hall(
                    "NOT_ENOUGH_CASH",
                    if hide_money {
                        "Столько наличных в кассе быть не должно — проверьте сумму".to_owned()
                    } else {
                        format!("В кассе должно быть {} сум — забрать больше нельзя", grouped(expected.max(0)))
                    },
                ));
            }
            let note = cut(trim(note), 200);
            run(c, "INSERT INTO cash_out (at, shift_id, amount, note, operator) VALUES (?1, ?2, ?3, ?4, ?5)", (by.now, id, amount, &note, by.operator))?;
            log(c, by, "shift.collect", About::default(), &json!({ "amount": amount, "note": note }))?;
            Ok((view(c, id)?, vec![]))
        })
    }

    /// Сдать смену. Идущие сессии не мешают: деньги за них уже здесь, а возврат пройдёт по следующей смене
    pub fn close_shift(&mut self, by: By, cash_counted: i64, note: &str) -> Result<ShiftView> {
        self.write(|c| {
            if cash_counted < 0 {
                return Err(Error::hall("VALIDATION", "Пересчитанные наличные — целое неотрицательное число"));
            }
            let id = require_shift(c)?;
            run(
                c,
                "UPDATE shifts SET status = 'closed', closed_at = ?1, closed_by = ?2, cash_counted = ?3, note = ?4 WHERE id = ?5",
                (by.now, by.operator, cash_counted, cut(note, 300), id),
            )?;
            let v = view(c, id)?;
            log(
                c,
                by,
                "shift.close",
                About::default(),
                &json!({ "cashCounted": cash_counted, "cashExpected": v.cash_expected, "discrepancy": v.discrepancy }),
            )?;
            Ok((v, vec![]))
        })
    }

    pub fn current_shift(&self) -> Result<Option<ShiftView>> {
        let c = self.read();
        open_shift_id(c)?.map(|id| view(c, id)).transpose()
    }

    pub fn shift(&self, id: i64) -> Result<ShiftView> {
        view(self.read(), id)
    }
}
