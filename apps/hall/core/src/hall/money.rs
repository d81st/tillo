//! Чем платят и как это попадает в кассу смены.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::guests::GuestView;
use super::{By, run};
use crate::errors::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Part {
    Cash,
    Card,
    Other,
    /// С баланса гостя: через кассу смены эти деньги не идут
    Balance,
}

impl Part {
    /// Через кассу — в том порядке, в каком возвращают, если способ не выбран
    pub(super) const DRAWER: [Self; 3] = [Self::Cash, Self::Card, Self::Other];

    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Cash => "cash",
            Self::Card => "card",
            Self::Other => "other",
            Self::Balance => "balance",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Payment {
    pub cash: i64,
    pub card: i64,
    pub other: i64,
    pub balance: i64,
}

impl Payment {
    pub fn total(&self) -> i64 {
        self.drawer() + self.balance
    }

    /// Сколько из этого проходит через кассу смены
    pub fn drawer(&self) -> i64 {
        self.cash + self.card + self.other
    }

    pub fn get(&self, p: Part) -> i64 {
        match p {
            Part::Cash => self.cash,
            Part::Card => self.card,
            Part::Other => self.other,
            Part::Balance => self.balance,
        }
    }

    pub(super) fn get_mut(&mut self, p: Part) -> &mut i64 {
        match p {
            Part::Cash => &mut self.cash,
            Part::Card => &mut self.card,
            Part::Other => &mut self.other,
            Part::Balance => &mut self.balance,
        }
    }

    /// Забрать `amount` частями по порядку: сначала из первого способа, сколько есть, потом из следующего
    pub(super) fn take(&mut self, amount: i64, order: impl IntoIterator<Item = Part>) -> Self {
        let (mut left, mut back) = (amount, Self::default());
        for p in order {
            let n = left.min(self.get(p));
            *self.get_mut(p) -= n;
            *back.get_mut(p) += n;
            left -= n;
        }
        back
    }

    /// Части не отрицательные; с баланса платит только гость с аккаунтом и не больше, чем есть
    pub(super) fn check(&self, guest: Option<&GuestView>) -> Result<()> {
        if [self.cash, self.card, self.other, self.balance].iter().any(|v| *v < 0) {
            return Err(Error::hall("VALIDATION", "Оплата — целые неотрицательные суммы"));
        }
        match guest {
            None if self.balance > 0 => Err(Error::hall("VALIDATION", "С баланса платит только гость с аккаунтом")),
            Some(g) if self.balance > g.balance => {
                Err(Error::hall("NO_BALANCE", format!("На балансе {} сум — не хватает {}", g.balance, self.balance - g.balance)))
            }
            _ => Ok(()),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) enum Way {
    Sale,
    Refund,
}

/// За что деньги: время в сессии, баланс гостя или бар
#[derive(Clone, Copy)]
pub(super) enum Of {
    Session(i64),
    Guest(i64),
    Bar(i64),
}

/// Сумма для человека: «12 000»
pub(super) fn grouped(n: i64, space: char) -> String {
    let d = n.to_string();
    let mut out = String::new();
    for (i, ch) in d.chars().enumerate() {
        if i > 0 && (d.len() - i).is_multiple_of(3) {
            out.push(space);
        }
        out.push(ch);
    }
    out
}

/// Движение денег в кассе смены: продажа — плюс, возврат — минус
pub(super) fn record(c: &Connection, shift: i64, of: Of, p: &Payment, by: By, way: Way) -> Result<()> {
    let (session, guest_op, bar) = match of {
        Of::Session(id) => (Some(id), None, None),
        Of::Guest(id) => (None, Some(id), None),
        Of::Bar(id) => (None, None, Some(id)),
    };
    let (kind, sign) = match way {
        Way::Sale => ("sale", 1),
        Way::Refund => ("refund", -1),
    };
    for m in Part::DRAWER {
        let v = p.get(m);
        if v > 0 {
            run(
                c,
                "INSERT INTO money (at, shift_id, session_id, guest_op_id, bar_sale_id, kind, method, amount, operator) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                (by.now, shift, session, guest_op, bar, kind, m.name(), sign * v, by.operator),
            )?;
        }
    }
    Ok(())
}
