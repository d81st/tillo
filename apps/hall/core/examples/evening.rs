//! Рука Rust в сверке вечеров (`cases/hall.test.ts`): действия зала строками JSON на входе, ответ на каждое — строкой на
//! выходе. Процесс выходит, не закрывая базу, — как при выключении света.
#![allow(clippy::unwrap_used, reason = "инструмент проверки: упасть — это и есть ответ")]

use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};
use tillo_hall_core::billing::{Band, Tariff};
use tillo_hall_core::db::Db;
use tillo_hall_core::errors::{Error, Result};
use tillo_hall_core::hall::{Buy, By, Hall, NewPackage, Part, Payment, SitePackage, Start};

#[derive(Deserialize)]
struct Step {
    now: i64,
    operator: String,
    #[serde(flatten)]
    op: Op,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Op {
    AddPc { name: String, zone: String },
    RenamePc { id: i64, name: String, zone: Option<String> },
    Service { id: i64, on: bool },
    RemovePc { id: i64 },
    Tariff { zone: String, hourly_rate: i64, bands: Vec<Band> },
    RemoveTariff { zone: String },
    SavePackage { id: Option<i64>, package: NewPackage },
    RemovePackage { id: i64 },
    SitePrices { tariffs: Vec<Tariff>, packages: Vec<SitePackage> },
    Quote { zone: String, purchase: Buy },
    OpenShift { cash_start: i64 },
    Collect { amount: i64, note: String, hide_money: bool },
    CloseShift { cash_counted: i64, note: String },
    CurrentShift,
    Start { pc_id: i64, guest_name: String, purchase: Option<Buy>, payment: Payment, online: bool, answers: bool, meanwhile: Vec<Step> },
    Extend { id: i64, purchase: Buy, payment: Payment },
    QuoteExtend { id: i64, purchase: Buy },
    Pause { id: i64, at: Option<i64> },
    Resume { id: i64 },
    Move { id: i64, to: i64, online: bool },
    Adjust { id: i64, minutes: i64, reason: String },
    PreviewStop { id: i64 },
    Stop { id: i64, payment: Payment, refund_to: Option<Part> },
    Session { id: i64 },
    Tick,
}

fn run(h: &mut Hall, step: Step) -> Result<Value> {
    let by = By { now: step.now, operator: &step.operator };
    Ok(match step.op {
        Op::AddPc { name, zone } => json!(h.add_pc(by, &name, &zone)?),
        Op::RenamePc { id, name, zone } => json!(h.rename_pc(by, id, &name, zone.as_deref())?),
        Op::Service { id, on } => json!(h.set_service(by, id, on)?),
        Op::RemovePc { id } => json!(h.remove_pc(by, id)?),
        Op::Tariff { zone, hourly_rate, bands } => json!(h.set_tariff(by, &zone, hourly_rate, &bands)?),
        Op::RemoveTariff { zone } => json!(h.remove_tariff(by, &zone)?),
        Op::SavePackage { id, package } => json!(h.save_package(by, id, &package)?),
        Op::RemovePackage { id } => json!(h.remove_package(by, id)?),
        Op::SitePrices { tariffs, packages } => json!(h.apply_site_prices(by.now, &tariffs, &packages)?),
        Op::Quote { zone, purchase } => json!(h.quote(&zone, purchase, by.now)?),
        Op::OpenShift { cash_start } => json!(h.open_shift(by, cash_start)?),
        Op::Collect { amount, note, hide_money } => json!(h.collect_cash(by, amount, &note, hide_money)?),
        Op::CloseShift { cash_counted, note } => json!(h.close_shift(by, cash_counted, &note)?),
        Op::CurrentShift => json!(h.current_shift()?),
        Op::Start { pc_id, guest_name, purchase, payment, online, answers, meanwhile } => {
            let start = h.begin_start(by, &Start { pc_id, guest_name: &guest_name, buy: purchase, payment }, online)?;
            let now = meanwhile.last().map_or(by.now, |s| s.now);
            let inner: Vec<Value> = meanwhile.into_iter().map(|s| reply(h, s)).collect();
            let out = if answers {
                h.confirm_start(By { now, ..by }, start).map(|v| json!(v))
            } else {
                h.cancel_start(start)?;
                Err(Error::hall("PC_NO_ANSWER", ""))
            };
            json!({ "meanwhile": inner, "started": said(out) })
        }
        Op::Extend { id, purchase, payment } => json!(h.extend_session(by, id, purchase, &payment)?),
        Op::QuoteExtend { id, purchase } => json!(h.quote_extend(id, purchase, by.now)?),
        Op::Pause { id, at } => json!(h.pause_session(by, id, at)?),
        Op::Resume { id } => json!(h.resume_session(by, id)?),
        Op::Move { id, to, online } => json!(h.move_session(by, id, to, online)?),
        Op::Adjust { id, minutes, reason } => json!(h.adjust_session(by, id, minutes, &reason)?),
        Op::PreviewStop { id } => json!(h.preview_stop(id, by.now)?),
        Op::Stop { id, payment, refund_to } => json!(h.stop_session(by, id, &payment, refund_to)?),
        Op::Session { id } => json!(h.session(id, by.now)?),
        Op::Tick => {
            let t = h.tick(by.now)?;
            json!({ "closed": t.closed, "failed": t.failed.iter().map(|(id, _)| id).collect::<Vec<_>>() })
        }
    })
}

fn said(r: Result<Value>) -> Value {
    match r {
        Ok(v) => json!({ "ok": v }),
        Err(Error::Hall { code, message }) => json!({ "code": code, "message": message }),
        Err(e) => json!({ "broken": e.to_string() }),
    }
}

fn reply(h: &mut Hall, step: Step) -> Value {
    let out = run(h, step);
    said(out)
}

fn main() {
    let path = std::env::args().nth(1).unwrap();
    let mut hall = Hall::new(Db::open(Path::new(&path)).unwrap(), 300).unwrap();
    for line in std::io::stdin().lines() {
        let mut out = reply(&mut hall, serde_json::from_str(&line.unwrap()).unwrap());
        out["changed"] = json!(hall.take_changed());
        println!("{out}");
    }
    std::process::exit(0);
}
