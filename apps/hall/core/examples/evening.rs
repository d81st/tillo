//! Рука Rust в сверке вечеров (`cases/hall.test.ts`): действия зала строками JSON на входе, ответ на каждое — строкой на
//! выходе. Процесс выходит, не закрывая базу, — как при выключении света.
#![allow(clippy::unwrap_used, reason = "инструмент проверки: упасть — это и есть ответ")]

use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};
use tillo_hall_core::billing::{Band, Tariff};
use tillo_hall_core::db::Db;
use tillo_hall_core::errors::{Error, Result};
use tillo_hall_core::hall::{
    Buy, By, DiscountRules, GuestEdit, GuestRules, Hall, LoggedIn, NewGuest, NewPackage, OnlineTopup, Part, Payment, ReferralRules, SiteCredit, SiteGuest,
    SitePackage, Start, Starting, Tier,
};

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
    Quote { zone: String, guest_id: Option<i64>, purchase: Buy },
    OpenShift { cash_start: i64 },
    Collect { amount: i64, note: String, hide_money: bool },
    CloseShift { cash_counted: i64, note: String },
    CurrentShift,
    Start { pc_id: i64, guest_name: String, guest_id: Option<i64>, purchase: Option<Buy>, payment: Payment, online: bool, answers: bool, meanwhile: Vec<Step> },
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
    AddGuest { guest: NewGuest },
    EditGuest { id: i64, edit: GuestEdit },
    RenewGuest { id: i64 },
    TopUp { id: i64, payment: Payment, note: String, confirmed: bool },
    PayOut { id: i64, amount: i64, method: Part, note: String },
    Lend { id: i64, amount: Option<i64> },
    SaveOnline { topup: OnlineTopup },
    UpdateOnline { id: i64, status: String },
    Online { id: i64 },
    WaitingOnline,
    Login { pc_id: i64, login: String, pin: String, accept: bool, online: bool, answers: bool, meanwhile: Vec<Step> },
    Logout { pc_id: i64 },
    GuestCard { id: i64 },
    Guests { q: String },
    BonusTiers { tiers: Vec<Tier> },
    DiscountRules { rules: DiscountRules },
    ReferralRules { rules: ReferralRules },
    GuestRules { rules: GuestRules },
    SiteCredit { list: Vec<SiteCredit> },
    ImportGuests { list: Vec<SiteGuest> },
}

/// Компьютер думает — тем временем в зале что-то происходит; потом он отвечает или молчит
fn wait(h: &mut Hall, by: By, start: Starting, answers: bool, meanwhile: Vec<Step>) -> Result<Value> {
    let now = meanwhile.last().map_or(by.now, |s| s.now);
    let inner: Vec<Value> = meanwhile.into_iter().map(|s| reply(h, s)).collect();
    let out = if answers {
        h.confirm_start(By { now, ..by }, start).map(|v| json!(v))
    } else {
        h.cancel_start(start)?;
        Err(Error::hall("PC_NO_ANSWER", ""))
    };
    Ok(json!({ "meanwhile": inner, "started": said(out) }))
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
        Op::Quote { zone, guest_id, purchase } => json!(h.quote(&zone, guest_id, purchase, by.now)?),
        Op::OpenShift { cash_start } => json!(h.open_shift(by, cash_start)?),
        Op::Collect { amount, note, hide_money } => json!(h.collect_cash(by, amount, &note, hide_money)?),
        Op::CloseShift { cash_counted, note } => json!(h.close_shift(by, cash_counted, &note)?),
        Op::CurrentShift => json!(h.current_shift()?),
        Op::Start { pc_id, guest_name, guest_id, purchase, payment, online, answers, meanwhile } => {
            let start = h.begin_start(by, &Start { pc_id, guest_name: &guest_name, guest_id, buy: purchase, payment }, online)?;
            wait(h, by, start, answers, meanwhile)?
        }
        Op::Login { pc_id, login, pin, accept, online, answers, meanwhile } => match h.begin_login(by.now, pc_id, &login, &pin, accept, online)? {
            LoggedIn::Back(v) => json!(v),
            LoggedIn::Starting(start) => wait(h, By { operator: "гость", ..by }, start, answers, meanwhile)?,
        },
        Op::Logout { pc_id } => json!(h.logout(by.now, pc_id)?),
        Op::AddGuest { guest } => json!(h.add_guest(by, &guest)?),
        Op::EditGuest { id, edit } => json!(h.edit_guest(by, id, &edit)?),
        Op::RenewGuest { id } => json!(h.renew_guest(by, id)?),
        Op::TopUp { id, payment, note, confirmed } => json!(h.top_up(by, id, &payment, &note, confirmed)?),
        Op::PayOut { id, amount, method, note } => json!(h.pay_out(by, id, amount, method, &note)?),
        Op::Lend { id, amount } => json!(h.lend(by, id, amount)?),
        Op::SaveOnline { topup } => json!(h.save_online(by, &topup)?),
        Op::UpdateOnline { id, status } => json!(h.update_online(by.now, id, &status)?),
        Op::Online { id } => json!(h.online(id, by.now)?),
        Op::WaitingOnline => json!(h.waiting_online()?),
        Op::GuestCard { id } => json!(h.guest_card(id, by.now)?),
        Op::Guests { q } => json!(h.guests(&q, 100, by.now)?),
        Op::BonusTiers { tiers } => json!(h.set_bonus_tiers(by, &tiers)?),
        Op::DiscountRules { rules } => json!(h.set_discount_rules(by, &rules)?),
        Op::ReferralRules { rules } => json!(h.set_referral_rules(by, rules)?),
        Op::GuestRules { rules } => json!(h.set_guest_rules(by, &rules)?),
        Op::SiteCredit { list } => json!(h.apply_site_credit(&list)?),
        Op::ImportGuests { list } => json!(h.import_guests(by.now, &list)?),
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
