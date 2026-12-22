//! Сверка с нынешним сервером зала случай в случай. Случаи пишет TypeScript: `cd apps/hall && npm run core:cases`.
#![allow(clippy::unwrap_used, reason = "в проверках упасть — это и есть ответ")]

use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};
use tillo_hall_core::billing::{self, PackageLength, Purchase, Segment, Tariff};
use tillo_hall_core::protocol::{FromPc, ToPc};

fn cases<T: for<'de> Deserialize<'de>>(name: &str) -> Vec<T> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("cases").join(format!("{name}.json"));
    let text =
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("нет случаев для сверки ({}: {e}) — cd apps/hall && npm run core:cases", path.display()));
    let list: Vec<T> = text.lines().map(|l| serde_json::from_str(l).unwrap_or_else(|e| panic!("{name}: {e}: {l}"))).collect();
    assert!(!list.is_empty(), "{name}: пусто");
    list
}

/// Показать первые расхождения и сколько их всего
fn report(name: &str, total: usize, bad: &[String]) {
    let shown: String = bad.iter().take(5).map(|b| b.chars().take(600).collect::<String>() + "\n").collect();
    assert!(bad.is_empty(), "{name}: расходится {} из {total}\n{shown}", bad.len());
}

#[derive(Deserialize)]
#[serde(tag = "fn", rename_all = "lowercase")]
enum Money {
    Rate { tariff: Tariff, from: i64, tz: i64 },
    Price { tariff: Tariff, from: i64, minutes: i64, tz: i64 },
    Minutes { tariff: Tariff, from: i64, amount: i64, max: i64, tz: i64 },
    Played { segments: Vec<Segment>, now: i64 },
    Charge { tariff: Tariff, segments: Vec<Segment>, now: i64, bought: Option<Bought>, tz: i64 },
    Package { minutes: i64, until: Option<i64>, sale: Option<(i64, i64)>, now: i64, tz: i64 },
    Round { amount: i64 },
    Days { days: Vec<u8> },
}

#[derive(Deserialize)]
struct Bought {
    paid: i64,
    minutes: i64,
}

fn money(m: Money) -> Value {
    match m {
        Money::Rate { tariff, from, tz } => json!(tariff.rate_at(from, tz)),
        Money::Price { tariff, from, minutes, tz } => json!(tariff.price_for_minutes(from, minutes, tz)),
        Money::Minutes { tariff, from, amount, max, tz } => json!(tariff.minutes_for_amount(from, amount, tz, max)),
        Money::Played { segments, now } => json!([billing::played_ms(&segments, now), billing::played_minutes(&segments, now)]),
        Money::Charge { tariff, segments, now, bought, tz } => {
            let bought = bought.map(|b| Purchase { paid: b.paid, minutes: b.minutes });
            json!(billing::charge_for(bought, &tariff, &segments, now, tz))
        }
        Money::Package { minutes, until, sale, now, tz } => {
            let length = until.map_or(PackageLength::Minutes(minutes), PackageLength::Until);
            json!([length.minutes(now, tz), billing::on_sale(sale, now, tz)])
        }
        Money::Round { amount } => json!(billing::round_up(amount)),
        Money::Days { days } => json!([billing::days_label(&days), billing::normalize_days(&days)]),
    }
}

#[test]
fn money_and_time() {
    let list: Vec<Value> = cases("billing");
    let bad: Vec<String> = list
        .iter()
        .filter_map(|c| {
            let ours = money(Money::deserialize(c).unwrap_or_else(|e| panic!("{e}: {c}")));
            (ours != c["result"]).then(|| format!("Rust: {ours}, Node: {c}"))
        })
        .collect();
    report("деньги и время", list.len(), &bad);
}

#[derive(Deserialize)]
struct Raw {
    raw: String,
    /// `null` — касса ответит «непонятное сообщение»
    result: Value,
}

#[test]
fn messages_from_pc() {
    let list: Vec<Raw> = cases("from-pc");
    let bad: Vec<String> = list
        .iter()
        .filter_map(|c| {
            let ours = FromPc::parse(&c.raw).map_or(Value::Null, |m| serde_json::to_value(m).unwrap());
            (ours != c.result).then(|| format!("{}\n  Rust: {ours}\n  Node: {}", c.raw, c.result))
        })
        .collect();
    report("сообщения с ПК", list.len(), &bad);
}

/// Каждое сообщение, которое касса шлёт сейчас, разбирается целиком (новое поле в TypeScript — ошибка здесь)
/// и пишется обратно таким же
#[test]
fn messages_to_pc() {
    let list: Vec<Value> = cases("to-pc");
    let bad: Vec<String> = list
        .iter()
        .filter_map(|c| match ToPc::deserialize(c) {
            Err(e) => Some(format!("{e}: {c}")),
            Ok(m) => {
                let ours = serde_json::to_value(&m).unwrap();
                (ours != *c).then(|| format!("Rust: {ours}\n  Node: {c}"))
            }
        })
        .collect();
    report("сообщения на ПК", list.len(), &bad);
}
