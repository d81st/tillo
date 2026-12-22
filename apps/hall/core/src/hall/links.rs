//! История связи: когда компьютер пропал, когда вернулся и играл ли гость. По ней видно, где плохой кабель, а где
//! виноват коммутатор или свет — тогда пропадают сразу многие. Отдельно — когда не работала сама касса.

use std::collections::HashMap;

use serde::Serialize;

use super::ids::PcId;
use super::{Hall, all, one, run};
use crate::billing::MINUTE;
use crate::db::Tx;
use crate::errors::Result;
use crate::words::words;

const DAY: i64 = 86_400_000;
/// Свободный компьютер вернулся быстрее — обрыв; дольше — его, скорее всего, просто выключили
const OFF_AFTER_MS: i64 = 30 * MINUTE;
/// Пропали почти одновременно: касса замечает пропажу пингом, моменты расходятся на секунды
const TOGETHER_MS: i64 = 15_000;
const TOGETHER_PCS: usize = 3;
/// Касса отмечается раз в полминуты; перерыв короче полутора минут — обычный перезапуск
const ALIVE_EVERY_MS: i64 = 30_000;
const KASSA_GAP_MS: i64 = 90_000;
const KEEP_MS: i64 = 180 * DAY;
const LIMIT: usize = 200;

words! {
    pub enum BreakKind {
        Lost = "lost",
        /// Выключили из кассы
        Power = "power",
        /// Обновлялась программа
        Update = "update",
        /// Не работала сама касса; в базе — `lost` без компьютера
        Kassa = "kassa",
    }
}

/// Одна запись; пропавшие одновременно — вместе
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LinkBreak {
    pub kind: BreakKind,
    pub from: i64,
    /// Когда вернулся последний; пусто — кто-то до сих пор не на связи
    pub to: Option<i64>,
    pub pcs: Vec<String>,
    /// Кто в этот момент играл
    pub guests: Vec<String>,
    /// Обрыв, а не выключенный компьютер
    pub fault: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worst {
    pub pc: String,
    pub drops: i64,
    pub with_guest: i64,
    pub down_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LinkHistory {
    pub from: i64,
    pub items: Vec<LinkBreak>,
    /// Хуже всех — первым; общие обрывы не входят: кабель компьютера в них не виноват
    pub worst: Vec<Worst>,
    /// Сколько раз связь терял сразу весь зал или его часть
    pub together: i64,
}

struct Row {
    pc: Option<PcId>,
    name: String,
    kind: BreakKind,
    from: i64,
    to: Option<i64>,
    playing: bool,
    guest: String,
}

impl Row {
    fn fault(&self, now: i64) -> bool {
        self.kind == BreakKind::Lost && self.pc.is_some() && (self.playing || self.to.unwrap_or(now) - self.from < OFF_AFTER_MS)
    }
}

/// Одного вида и почти одновременно — одна группа
fn group(rows: Vec<Row>) -> Vec<Vec<Row>> {
    let mut groups: Vec<Vec<Row>> = Vec::new();
    let mut open: HashMap<BreakKind, usize> = HashMap::new();
    for r in rows {
        if r.pc.is_some() {
            if let Some(&i) = open.get(&r.kind).filter(|i| r.from - groups[**i][0].from <= TOGETHER_MS) {
                groups[i].push(r);
                continue;
            }
            open.insert(r.kind, groups.len());
        }
        groups.push(vec![r]);
    }
    groups
}

/// Повторы убраны, порядок прежний
fn distinct<T: PartialEq>(list: impl Iterator<Item = T>) -> Vec<T> {
    list.fold(Vec::new(), |mut out, x| {
        if !out.contains(&x) {
            out.push(x);
        }
        out
    })
}

fn describe(part: &[Row], now: i64) -> LinkBreak {
    let r = &part[0];
    LinkBreak {
        kind: if r.pc.is_none() { BreakKind::Kassa } else { r.kind },
        from: r.from,
        to: part.iter().map(|r| r.to).collect::<Option<Vec<_>>>().and_then(|t| t.into_iter().max()),
        pcs: distinct(part.iter().filter(|r| r.pc.is_some()).map(|r| r.name.clone())),
        guests: part.iter().filter(|r| r.playing).map(|r| if r.guest.is_empty() { "гость".to_owned() } else { r.guest.clone() }).collect(),
        fault: part.iter().any(|r| r.fault(now)),
    }
}

fn stamp(c: &Tx, now: i64) -> Result<()> {
    run(c, "INSERT INTO settings (key, value) VALUES ('aliveAt', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [now.to_string()])?;
    Ok(())
}

impl Hall {
    /// Компьютер пропал. `at` — последний сигнал от него; `power` — его только что выключили из кассы
    pub fn link_lost(&mut self, pc: PcId, at: i64, power: bool) -> Result<()> {
        self.write(|c| {
            let guest: Option<String> = one(c, "SELECT guest_name FROM sessions WHERE pc_id = ?1 AND status IN ('active', 'paused')", [pc], |r| r.get(0))?;
            run(
                c,
                "INSERT INTO link_breaks (pc_id, pc_name, version, kind, from_ms, playing, guest_name) SELECT id, name, version, ?1, ?2, ?3, ?4 FROM pcs WHERE id = ?5",
                (if power { BreakKind::Power } else { BreakKind::Lost }, at, guest.is_some(), guest.unwrap_or_default(), pc),
            )?;
            Ok(((), vec![]))
        })
    }

    /// Компьютер снова на связи. С другой версией программы — это было обновление, а не обрыв
    pub fn link_back(&mut self, now: i64, pc: PcId) -> Result<()> {
        self.write(|c| {
            back(c, now, pc)?;
            Ok(((), vec![]))
        })
    }

    /// Касса запустилась. `restored` — поставлена копия базы: отметка в ней старая, перерыв по ней считать нельзя
    pub fn started(&mut self, now: i64, restored: bool) -> Result<()> {
        self.write(|c| {
            let prev: Option<String> = one(c, "SELECT value FROM settings WHERE key = 'aliveAt'", [], |r| r.get(0))?;
            let prev = prev.and_then(|v| v.parse::<i64>().ok()).filter(|p| !restored && *p > 0 && now - p > KASSA_GAP_MS);
            if let Some(prev) = prev {
                run(c, "INSERT INTO link_breaks (kind, from_ms, to_ms) VALUES ('lost', ?1, ?2)", (prev, now))?;
            }
            run(c, "DELETE FROM link_breaks WHERE from_ms < ?1 AND to_ms < ?1", [now - KEEP_MS])?;
            stamp(c, now)?;
            Ok(((), vec![]))
        })?;
        self.stamped_at = now;
        Ok(())
    }

    /// Касса работает: отметка раз в полминуты
    pub(super) fn alive(&mut self, now: i64) -> Result<()> {
        if (now - self.stamped_at).abs() >= ALIVE_EVERY_MS {
            self.write(|c| Ok((stamp(c, now)?, vec![])))?;
            self.stamped_at = now;
        }
        Ok(())
    }

    /// Обрывы за сегодня по компьютерам — те же, что в истории
    pub fn drops_today(&self, now: i64) -> Result<HashMap<PcId, i64>> {
        let tz = self.tz * MINUTE;
        let start = (now + tz).div_euclid(DAY) * DAY - tz;
        let sql = "SELECT pc_id, COUNT(*) FROM link_breaks WHERE from_ms >= ?1 AND kind = 'lost' AND pc_id IS NOT NULL
                   AND (playing = 1 OR COALESCE(to_ms, ?2) - from_ms < ?3) GROUP BY pc_id";
        Ok(all(self.read(), sql, (start, now, OFF_AFTER_MS), |r| Ok((r.get(0)?, r.get(1)?)))?.into_iter().collect())
    }

    pub fn link_history(&self, now: i64, days: i64) -> Result<LinkHistory> {
        let from = now - days * DAY;
        let sql = "SELECT pc_id, pc_name, kind, from_ms, to_ms, playing, guest_name FROM link_breaks WHERE from_ms >= ?1 ORDER BY from_ms, id";
        let rows = all(self.read(), sql, [from], |r| {
            Ok(Row { pc: r.get(0)?, name: r.get(1)?, kind: r.get(2)?, from: r.get(3)?, to: r.get(4)?, playing: r.get(5)?, guest: r.get(6)? })
        })?;
        let (mut items, mut together) = (Vec::new(), 0);
        let mut worst: Vec<(PcId, Worst)> = Vec::new();
        for g in group(rows) {
            if distinct(g.iter().map(|r| r.pc)).len() >= TOGETHER_PCS {
                together += i64::from(g.iter().any(|r| r.fault(now)));
                items.push(describe(&g, now));
                continue;
            }
            // Два соседа, пропавшие рядом по времени, — ещё не общий обрыв: каждый отдельно
            for r in &g {
                items.push(describe(std::slice::from_ref(r), now));
                let Some(pc) = r.pc.filter(|_| r.fault(now)) else { continue };
                let i = worst.iter().position(|w| w.0 == pc).unwrap_or_else(|| {
                    worst.push((pc, Worst { pc: String::new(), drops: 0, with_guest: 0, down_ms: 0 }));
                    worst.len() - 1
                });
                let w = &mut worst[i].1;
                w.pc.clone_from(&r.name);
                w.drops += 1;
                w.with_guest += i64::from(r.playing);
                w.down_ms += r.to.unwrap_or(now) - r.from;
            }
        }
        worst.sort_by_key(|(_, w)| (-w.drops, -w.down_ms));
        items.reverse();
        items.truncate(LIMIT);
        Ok(LinkHistory { from, items, worst: worst.into_iter().map(|w| w.1).collect(), together })
    }
}

pub(super) fn back(c: &Tx, now: i64, pc: PcId) -> Result<()> {
    run(
        c,
        "UPDATE link_breaks SET to_ms = MAX(from_ms, ?1),
           kind = CASE WHEN kind = 'lost' AND version <> '' AND version <> (SELECT version FROM pcs WHERE id = link_breaks.pc_id) THEN 'update' ELSE kind END
         WHERE pc_id = ?2 AND to_ms IS NULL",
        (now, pc),
    )?;
    Ok(())
}
