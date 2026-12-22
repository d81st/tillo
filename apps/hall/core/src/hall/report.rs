//! Что касса показывает о прошедшем: журнал, смены, завершённые сессии и отчёт смены для печати.

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use super::ids::{PcId, SessionId, ShiftId};
use super::money::{Part, Way};
use super::sessions::{SessionView, view as session_view};
use super::shifts::{ShiftStatus, ShiftView, view as shift_view};
use super::{Hall, all, one};
use crate::errors::Result;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub at: i64,
    pub kind: String,
    pub pc_id: Option<PcId>,
    pub session_id: Option<SessionId>,
    pub operator: String,
    pub data: Value,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct ByMethod {
    pub cash: i64,
    pub card: i64,
    pub other: i64,
}

impl ByMethod {
    fn set(&mut self, method: Part, v: i64) {
        match method {
            Part::Cash => self.cash = v,
            Part::Card => self.card = v,
            // С баланса гостя через кассу смены не платят: такой строки в деньгах смены нет
            Part::Other | Part::Balance => self.other = v,
        }
    }
}

/// За что деньги: время, бар, баланс гостей
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct BySource {
    pub time: ByMethod,
    pub bar: ByMethod,
    pub balance: ByMethod,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Taken {
    pub name: String,
    pub net: i64,
}

/// X — смена открыта, снимать можно сколько угодно; Z — сдана, повторный всегда тот же. Это не фискальный чек
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftReport {
    pub kind: &'static str,
    pub club: String,
    pub at: i64,
    pub by: String,
    pub shift: ShiftView,
    pub sales: BySource,
    pub refunds: BySource,
    pub refund_count: i64,
    pub topup_count: i64,
    /// Кто сколько принял
    pub operators: Vec<Taken>,
    /// Минуты, которые кассир добавил или снял вручную
    pub free_minutes: i64,
    pub fine_minutes: i64,
    /// Выручка всех смен до этой включительно: уменьшиться без следа она не может
    pub grand_total: i64,
}

fn number(c: &Connection, sql: &str, p: impl rusqlite::Params) -> Result<i64> {
    Ok(one(c, sql, p, |r| r.get(0))?.unwrap_or(0))
}

impl Hall {
    /// Журнал — новое сверху
    pub fn events(&self, limit: i64) -> Result<Vec<Event>> {
        all(self.read(), "SELECT at, kind, pc_id, session_id, operator, data FROM events ORDER BY id DESC LIMIT ?1", [limit], |r| {
            let data: String = r.get(5)?;
            Ok(Event {
                at: r.get(0)?,
                kind: r.get(1)?,
                pc_id: r.get(2)?,
                session_id: r.get(3)?,
                operator: r.get(4)?,
                data: serde_json::from_str(&data).unwrap_or(Value::Null),
            })
        })
    }

    pub fn last_shifts(&self, limit: i64) -> Result<Vec<ShiftView>> {
        let c = self.read();
        all(c, "SELECT id FROM shifts ORDER BY id DESC LIMIT ?1", [limit], |r| r.get(0))?.into_iter().map(|id| shift_view(c, id)).collect()
    }

    /// Завершённые сессии — новые сверху; `shift` — только этой смены
    pub fn closed_sessions(&self, now: i64, limit: i64, shift: Option<ShiftId>) -> Result<Vec<SessionView>> {
        let c = self.read();
        let last = "ORDER BY ended_at DESC, id DESC LIMIT ?1";
        let ids: Vec<SessionId> = match shift {
            Some(shift) => all(c, &format!("SELECT id FROM sessions WHERE status = 'done' AND shift_id = ?2 {last}"), (limit, shift), |r| r.get(0))?,
            None => all(c, &format!("SELECT id FROM sessions WHERE status = 'done' {last}"), [limit], |r| r.get(0))?,
        };
        ids.into_iter().map(|id| session_view(c, id, now)).collect()
    }

    pub fn shift_report(&self, now: i64, id: ShiftId, by: &str) -> Result<ShiftReport> {
        let c = self.read();
        let shift = shift_view(c, id)?;
        let (mut sales, mut refunds) = (BySource::default(), BySource::default());
        let sql = "SELECT CASE WHEN bar_sale_id IS NOT NULL THEN 'bar' WHEN guest_op_id IS NOT NULL THEN 'balance' ELSE 'time' END, kind, method, SUM(amount)
                   FROM money WHERE shift_id = ?1 GROUP BY 1, 2, 3";
        let sums: Vec<(String, Way, Part, i64)> = all(c, sql, [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        for (source, way, method, total) in sums {
            let (to, total) = if way == Way::Sale { (&mut sales, total) } else { (&mut refunds, -total) };
            match source.as_str() {
                "bar" => to.bar.set(method, total),
                "balance" => to.balance.set(method, total),
                _ => to.time.set(method, total),
            }
        }
        let until = shift.closed_at.unwrap_or(now);
        let minutes = |kind: &str| {
            let sql = "SELECT ABS(COALESCE(SUM(json_extract(data, '$.minutes')), 0)) FROM events WHERE kind = ?1 AND at >= ?2 AND at <= ?3";
            number(c, sql, (kind, shift.opened_at, until))
        };
        Ok(ShiftReport {
            kind: if shift.status == ShiftStatus::Open { "X" } else { "Z" },
            club: super::screen::club_name(c)?,
            at: now,
            by: by.to_owned(),
            sales,
            refunds,
            // Возврат наличными и картой сразу — один возврат: обе записи сделаны в один момент по одной сессии
            refund_count: number(
                c,
                "SELECT COUNT(*) FROM (SELECT DISTINCT at, session_id, guest_op_id FROM money WHERE shift_id = ?1 AND kind = 'refund')",
                [id],
            )?,
            topup_count: number(c, "SELECT COUNT(*) FROM guest_ops WHERE shift_id = ?1 AND kind = 'topup'", [id])?,
            operators: all(c, "SELECT operator, SUM(amount) AS net FROM money WHERE shift_id = ?1 GROUP BY operator ORDER BY net DESC, operator", [id], |r| {
                Ok(Taken { name: r.get(0)?, net: r.get(1)? })
            })?,
            free_minutes: minutes("session.free")?,
            fine_minutes: minutes("session.fine")?,
            grand_total: number(c, "SELECT COALESCE(SUM(amount), 0) FROM money WHERE shift_id <= ?1", [id])?,
            shift,
        })
    }
}
