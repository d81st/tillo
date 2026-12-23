//! Рука Rust в сверке вечеров (`cases/hall.test.ts`): действия зала строками JSON на входе, ответ на каждое — строкой на
//! выходе. Процесс выходит, не закрывая базу, — как при выключении света.
#![allow(clippy::unwrap_used, reason = "инструмент проверки: упасть — это и есть ответ")]

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};
use tillo_hall_core::billing::{Band, Tariff};
use tillo_hall_core::db::Db;
use tillo_hall_core::errors::{Code, Error, Result};
use tillo_hall_core::hall::{
    AppsControl, BookingRules, Buy, By, DiscountRules, Enrollment, GuestEdit, GuestRules, Hall, LoggedIn, NewBooking, NewGame, NewGuest, NewPackage, NewSale,
    NewStaff, Offline, OnlineTopup, Part, Payment, Product, ReferralRules, Rights, SiteCredit, SiteGuest, SitePackage, SiteStaff, StaffEdit, Start, Starting,
    Switch, Tier,
};
use tillo_hall_core::hall::{BookingId, GameId, GuestId, PackageId, PcId, SessionId, ShiftId, StaffId, TopupId};
use tillo_hall_core::protocol::Hardware;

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
    AddPc {
        name: String,
        zone: String,
        #[serde(default)]
        mac: String,
    },
    RenamePc {
        id: PcId,
        name: String,
        zone: Option<String>,
        mac: Option<String>,
    },
    Service {
        id: PcId,
        on: bool,
    },
    RemovePc {
        id: PcId,
    },
    Tariff {
        zone: String,
        hourly_rate: i64,
        bands: Vec<Band>,
    },
    RemoveTariff {
        zone: String,
    },
    SavePackage {
        id: Option<PackageId>,
        package: NewPackage,
    },
    RemovePackage {
        id: PackageId,
    },
    SitePrices {
        tariffs: Vec<Tariff>,
        packages: Vec<SitePackage>,
    },
    Quote {
        zone: String,
        guest_id: Option<GuestId>,
        purchase: Buy,
    },
    OpenShift {
        cash_start: i64,
    },
    Collect {
        amount: i64,
        note: String,
        hide_money: bool,
    },
    CloseShift {
        cash_counted: i64,
        note: String,
    },
    CurrentShift,
    Start {
        pc_id: PcId,
        guest_name: String,
        guest_id: Option<GuestId>,
        booking_id: Option<BookingId>,
        #[serde(default)]
        ignore_booking: bool,
        purchase: Option<Buy>,
        payment: Payment,
        online: bool,
        answers: bool,
        meanwhile: Vec<Step>,
    },
    Extend {
        id: SessionId,
        purchase: Buy,
        payment: Payment,
    },
    QuoteExtend {
        id: SessionId,
        purchase: Buy,
    },
    Pause {
        id: SessionId,
        at: Option<i64>,
    },
    Resume {
        id: SessionId,
    },
    Move {
        id: SessionId,
        to: PcId,
        online: bool,
        ignore_booking: bool,
    },
    Adjust {
        id: SessionId,
        minutes: i64,
        reason: String,
    },
    PreviewStop {
        id: SessionId,
    },
    Stop {
        id: SessionId,
        payment: Payment,
        refund_to: Option<Part>,
    },
    Session {
        id: SessionId,
    },
    Tick,
    AddGuest {
        guest: NewGuest,
    },
    EditGuest {
        id: GuestId,
        edit: GuestEdit,
    },
    RenewGuest {
        id: GuestId,
    },
    TopUp {
        id: GuestId,
        payment: Payment,
        note: String,
        confirmed: bool,
    },
    PayOut {
        id: GuestId,
        amount: i64,
        method: Part,
        note: String,
    },
    Lend {
        id: GuestId,
        amount: Option<i64>,
    },
    SaveOnline {
        topup: OnlineTopup,
    },
    UpdateOnline {
        id: TopupId,
        status: String,
    },
    Online {
        id: TopupId,
    },
    WaitingOnline,
    Login {
        pc_id: PcId,
        login: String,
        pin: String,
        accept: bool,
        online: bool,
        answers: bool,
        meanwhile: Vec<Step>,
    },
    Logout {
        pc_id: PcId,
    },
    GuestCard {
        id: GuestId,
    },
    Guests {
        q: String,
    },
    BonusTiers {
        tiers: Vec<Tier>,
    },
    DiscountRules {
        rules: DiscountRules,
    },
    ReferralRules {
        rules: ReferralRules,
    },
    GuestRules {
        rules: GuestRules,
    },
    SiteCredit {
        list: Vec<SiteCredit>,
    },
    ImportGuests {
        list: Vec<SiteGuest>,
    },
    BookingRules {
        rules: BookingRules,
    },
    Book {
        booking: NewBooking,
    },
    CancelBooking {
        id: BookingId,
    },
    Bookings {
        from: i64,
        to: i64,
    },
    BookingOf {
        id: PcId,
    },
    Catalog {
        list: Vec<Product>,
    },
    Sell {
        sale: NewSale,
    },
    Products,
    Sales,
    AddStaff {
        staff: NewStaff,
    },
    EditStaff {
        id: StaffId,
        edit: StaffEdit,
    },
    Enter {
        login: String,
        password: String,
    },
    Who {
        token: String,
    },
    Leave {
        token: String,
    },
    LoginKind {
        login: String,
    },
    SaveSiteStaff {
        user: SiteStaff,
        password: String,
    },
    SiteStaff {
        list: Vec<SiteStaff>,
    },
    DropSiteStaff,
    Staff,
    Rights {
        rights: Rights,
    },
    LinkLost {
        id: PcId,
        at: i64,
        power: bool,
    },
    LinkBack {
        id: PcId,
    },
    Started {
        restored: bool,
    },
    LinkHistory {
        days: i64,
    },
    Drops,
    PauseOffline {
        offline: Vec<Offline>,
        ids: Option<Vec<SessionId>>,
    },
    Events,
    /// Код этого компьютера, выданный этим же сервером; `kind`: own — свой, hall — общий, bad — неверный
    Claim {
        kind: String,
        id: PcId,
        machine: String,
        version: String,
    },
    NewCode {
        id: PcId,
    },
    Enroll {
        zone: String,
    },
    StopEnroll,
    Enrollment,
    /// Подключение по ключу, выданному этим же сервером
    Hello {
        id: PcId,
        machine: String,
        version: String,
    },
    ImportPcs {
        text: String,
        dry_run: bool,
    },
    Switch {
        what: Switch,
        on: bool,
    },
    ExitPin {
        pin: Option<String>,
    },
    Apps {
        rules: AppsControl,
    },
    ClubName {
        name: String,
    },
    Hardware {
        id: PcId,
        told: Hardware,
    },
    CheckHardware {
        id: PcId,
    },
    HardwareList,
    Mute {
        id: PcId,
        on: bool,
    },
    Call {
        id: PcId,
    },
    AnswerCall {
        id: PcId,
    },
    SaveGame {
        id: Option<GameId>,
        game: NewGame,
    },
    RemoveGame {
        id: GameId,
    },
    Launched {
        id: PcId,
        game: GameId,
        at: Option<i64>,
    },
    SpentNow,
    Shifts,
    Closed {
        shift: Option<ShiftId>,
    },
    Report {
        id: ShiftId,
    },
}

/// Компьютер думает — тем временем в зале что-то происходит; потом он отвечает или молчит
fn wait(h: &mut Hall, given: &mut Given, by: By, start: Starting, answers: bool, meanwhile: Vec<Step>) -> Result<Value> {
    let now = meanwhile.last().map_or(by.now, |s| s.now);
    let inner: Vec<Value> = meanwhile.into_iter().map(|s| reply(h, given, s)).collect();
    let out = if answers {
        h.confirm_start(By { now, ..by }, start).map(|v| json!(v))
    } else {
        h.cancel_start(start)?;
        Err(Error::hall(Code::PcNoAnswer, ""))
    };
    Ok(json!({ "meanwhile": inner, "started": said(out) }))
}

/// Коды и ключи, выданные за этот запуск: у каждого сервера они свои
#[derive(Default)]
struct Given {
    codes: HashMap<PcId, String>,
    keys: HashMap<PcId, String>,
}

fn without_code(e: Enrollment) -> Value {
    json!({ "until": e.until, "zone": e.zone, "added": e.added })
}

fn run(h: &mut Hall, given: &mut Given, step: Step) -> Result<Value> {
    let by = By { now: step.now, operator: &step.operator };
    Ok(match step.op {
        Op::AddPc { name, zone, mac } => {
            let pc = h.add_pc(by, &name, &zone, &mac)?;
            given.codes.insert(pc.id, pc.pair.code);
            json!(pc.id)
        }
        Op::RenamePc { id, name, zone, mac } => json!(h.rename_pc(by, id, &name, zone.as_deref(), mac.as_deref())?),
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
        Op::Start { pc_id, guest_name, guest_id, booking_id, ignore_booking, purchase, payment, online, answers, meanwhile } => {
            let start = h.begin_start(by, &Start { pc_id, guest_name: &guest_name, guest_id, booking_id, ignore_booking, buy: purchase, payment }, online)?;
            wait(h, given, by, start, answers, meanwhile)?
        }
        Op::Login { pc_id, login, pin, accept, online, answers, meanwhile } => {
            match h.begin_login(by.now, pc_id, &h.guest_question(by.now, &login)?.check(&pin), accept, online)? {
                LoggedIn::Back(v) => json!(v),
                LoggedIn::Starting(start) => wait(h, given, By { operator: "гость", ..by }, start, answers, meanwhile)?,
            }
        }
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
        Op::Move { id, to, online, ignore_booking } => json!(h.move_session(by, id, to, online, ignore_booking)?),
        Op::Adjust { id, minutes, reason } => json!(h.adjust_session(by, id, minutes, &reason)?),
        Op::PreviewStop { id } => json!(h.preview_stop(id, by.now)?),
        Op::Stop { id, payment, refund_to } => json!(h.stop_session(by, id, &payment, refund_to)?),
        Op::Session { id } => json!(h.session(id, by.now)?),
        Op::BookingRules { rules } => json!(h.set_booking_rules(by, rules)?),
        Op::Book { booking } => json!(h.book(by, &booking)?),
        Op::CancelBooking { id } => json!(h.cancel_booking(by, id)?),
        Op::Bookings { from, to } => json!(h.bookings(from, to)?),
        Op::BookingOf { id } => json!(h.booking_of(id, by.now)?),
        Op::Catalog { list } => json!(h.apply_catalog(&list)?),
        Op::Sell { sale } => json!(h.sell(by, &sale)?),
        Op::Products => json!(h.products()?),
        Op::Sales => json!(h.sales(30)?),
        Op::AddStaff { staff } => json!(h.add_staff(by, &staff)?),
        Op::EditStaff { id, edit } => json!(h.edit_staff(by, id, &edit)?),
        Op::Enter { login, password } => json!(h.enter(by.now, &h.staff_question(by.now, &login)?.check(&password))?),
        Op::Who { token } => json!(h.who(by.now, &token)?),
        Op::Leave { token } => json!(h.leave(&token)?),
        Op::LoginKind { login } => json!(h.login_kind(&login)?),
        Op::SaveSiteStaff { user, password } => json!(h.save_site_staff(by.now, &user, &password)?),
        Op::SiteStaff { list } => json!(h.apply_site_staff(&list)?),
        Op::DropSiteStaff => json!(h.drop_site_staff()?),
        Op::Staff => json!((h.no_staff()?, h.staff()?)),
        Op::Rights { rights } => json!(h.set_rights(by, rights)?),
        Op::LinkLost { id, at, power } => json!(h.link_lost(id, at, power)?),
        Op::LinkBack { id } => json!(h.link_back(by.now, id)?),
        Op::Started { restored } => json!(h.started(by.now, restored)?),
        Op::LinkHistory { days } => json!(h.link_history(by.now, days)?),
        Op::Drops => {
            let mut d: Vec<_> = h.drops_today(by.now)?.into_iter().collect();
            d.sort_unstable();
            json!(d)
        }
        Op::PauseOffline { offline, ids } => json!({ "list": h.offline_sessions(by.now, &offline)?, "paused": h.pause_offline(by, &offline, ids.as_deref())? }),
        Op::Claim { kind, id, machine, version } => {
            let code = match kind.as_str() {
                "own" => given.codes.get(&id).cloned(),
                "hall" => h.enrollment(by.now)?.map(|e| e.code),
                _ => None,
            };
            let paired = h.claim_code(by.now, &code.unwrap_or_else(|| "нет".to_owned()), &machine, &version)?;
            if let Some(p) = &paired {
                given.keys.insert(p.pc_id, p.key.clone());
            }
            json!(paired)
        }
        Op::NewCode { id } => {
            let c = h.new_pair_code(by.now, id)?;
            given.codes.insert(id, c.code);
            json!(c.expires_at)
        }
        Op::Enroll { zone } => without_code(h.start_enrollment(by, &zone)?),
        Op::StopEnroll => json!(h.stop_enrollment(by)?),
        Op::Enrollment => h.enrollment(by.now)?.map_or(Value::Null, without_code),
        Op::Hello { id, machine, version } => {
            let found = h.pc_by_key(given.keys.get(&id).map_or("нет", String::as_str))?;
            if let Some((id, _)) = &found {
                h.pc_connected(by.now, *id, &machine, &version)?;
            }
            json!(found)
        }
        Op::ImportPcs { text, dry_run } => json!(h.import_pcs(by, &text, dry_run)?),
        Op::Switch { what, on } => json!(h.set_switch(by, what, on)?),
        Op::ExitPin { pin } => json!(h.set_exit_pin(by, pin.as_deref())?),
        Op::Apps { rules } => json!(h.set_apps_control(by, &rules)?),
        Op::ClubName { name } => json!(h.set_club_name(&name)?),
        Op::Hardware { id, told } => json!(h.note_hardware(by.now, id, told)?),
        Op::CheckHardware { id } => json!(h.check_hardware(by, id)?),
        Op::HardwareList => json!(h.hardware()?),
        Op::Mute { id, on } => json!(h.set_muted(by, id, on)?),
        Op::Call { id } => json!(h.call_admin(by.now, id)?),
        Op::AnswerCall { id } => json!(h.answer_call(by, id)?),
        Op::SaveGame { id, game } => json!(h.save_game(by, id, &game)?),
        Op::RemoveGame { id } => json!(h.remove_game(by, id)?),
        Op::Launched { id, game, at } => json!(h.game_launched(by.now, id, game, at)?),
        Op::SpentNow => json!(h.spent_now(by.now)?),
        Op::Events => json!(h.events(30)?),
        Op::Shifts => json!(h.last_shifts(10)?),
        Op::Closed { shift } => json!(h.closed_sessions(by.now, 20, shift)?),
        Op::Report { id } => json!(h.shift_report(by.now, id, by.operator)?),
        Op::Tick => {
            let t = h.tick(by.now)?;
            json!({ "closed": t.closed, "failed": t.failed.iter().map(|(id, _)| id).chain(t.trouble.iter().map(|_| &SessionId(0))).collect::<Vec<_>>() })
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

fn reply(h: &mut Hall, given: &mut Given, step: Step) -> Value {
    let out = run(h, given, step);
    said(out)
}

/// Когда закончилось действие: пока компьютер думал, время шло
fn last_moment(op: &Op) -> i64 {
    match op {
        Op::Start { meanwhile, .. } | Op::Login { meanwhile, .. } => meanwhile.last().map_or(0, |s| s.now),
        _ => 0,
    }
}

fn main() {
    let path = std::env::args().nth(1).unwrap();
    let mut hall = Hall::new(Db::open(Path::new(&path)).unwrap(), 300).unwrap();
    let mut given = Given::default();
    for line in std::io::stdin().lines() {
        let step: Step = serde_json::from_str(&line.unwrap()).unwrap();
        let now = step.now.max(last_moment(&step.op));
        let mut out = reply(&mut hall, &mut given, step);
        let changed = hall.take_changed();
        out["screens"] = json!(hall.screens(now, &changed).unwrap());
        out["changed"] = json!(changed);
        println!("{out}");
    }
    std::process::exit(0);
}
