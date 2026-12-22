//! Что присылает экран. Разобранная форма уже проверена: пределы — в самих типах.

use serde::Deserialize;

use crate::billing::Band;
use crate::check::{Exact, Few, Id, Minute, Money, Obj, Text, Whole, pair_code};
use crate::hall::{
    AppsControl, BookingRules, Buy, DiscountRules, GuestEdit, GuestRules, Item, NewBooking, NewGame, NewGuest, NewPackage, NewSale, NewStaff, Part, Payment,
    ReferralRules, Rights, Role, StaffEdit, Tier,
};
use crate::hall::{BookingId, GuestId, PackageId, PcId, ProductId, SessionId};
use crate::net::kassa::NewSession;
use crate::protocol::{GameKind, PowerAction};
use crate::updates::is_version;

type Minutes = Whole<1, 4320>;
type Sum = Whole<1, 1_000_000_000>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    pub club_name: Text<1, 60>,
    pub login: Text<0, 30>,
    pub name: Text<0, 60>,
    pub password: Exact<6, 200>,
}

#[derive(Deserialize)]
pub struct Login {
    pub login: Text<0, 60>,
    pub password: Exact<1, 200>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Club {
    pub club_name: Text<1, 60>,
}

/* ---------- Компьютеры ---------- */

#[derive(Deserialize)]
pub struct Pc {
    pub name: Text<1, 40>,
    #[serde(default)]
    pub zone: Text<0, 30>,
    pub mac: Option<Text<0, 40>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcImport {
    pub text: Exact<0, 40_000>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Deserialize)]
pub struct On {
    pub on: bool,
}

#[derive(Deserialize)]
pub struct Muted {
    pub muted: bool,
}

#[derive(Deserialize)]
pub struct Enabled {
    pub enabled: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wifi {
    pub wifi_allowed: bool,
}

#[derive(Deserialize)]
pub struct Message {
    pub text: Text<1, 300>,
}

#[derive(Deserialize)]
pub struct Power {
    pub action: PowerAction,
}

#[derive(Deserialize)]
pub struct Volume {
    pub level: Whole<0, 100>,
}

#[derive(Deserialize)]
pub struct Enroll {
    #[serde(default)]
    pub zone: Exact<0, 40>,
}

#[derive(Deserialize)]
pub struct ExitPin {
    #[serde(deserialize_with = "named")]
    pub pin: Option<Exact<0, 8>>,
}

#[derive(Deserialize)]
pub struct Cleanup {
    pub accounts: Option<bool>,
    pub apps: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Apps {
    pub allow_only: Option<bool>,
    pub allowed_apps: Option<Few<Exact<0, 260>, 200>>,
}

impl Apps {
    pub fn over(self, was: AppsControl) -> AppsControl {
        AppsControl {
            allow_only: self.allow_only.unwrap_or(was.allow_only),
            allowed_apps: self.allowed_apps.map_or(was.allowed_apps, |a| a.take().into_iter().map(Exact::take).collect()),
        }
    }
}

#[derive(Deserialize)]
pub struct Game {
    pub name: Exact<0, 80>,
    #[serde(default)]
    pub category: Exact<0, 40>,
    pub kind: GameKind,
    pub launch: Exact<0, 260>,
    #[serde(default)]
    pub args: Exact<0, 260>,
    #[serde(default)]
    pub zones: Few<Exact<0, 40>, 50>,
}

impl From<Game> for NewGame {
    fn from(g: Game) -> Self {
        Self {
            name: g.name.take(),
            category: g.category.take(),
            kind: g.kind,
            launch: g.launch.take(),
            args: g.args.take(),
            zones: g.zones.take().into_iter().map(Exact::take).collect(),
        }
    }
}

/* ---------- Цены ---------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PriceBand {
    from: Minute,
    to: Minute,
    hourly_rate: Money,
    #[serde(default)]
    days: Few<Whole<0, 6>, 7>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tariff {
    #[serde(default)]
    pub zone: Text<0, 30>,
    pub hourly_rate: Money,
    #[serde(default)]
    bands: Few<Obj<PriceBand>, 8>,
}

impl Tariff {
    pub fn parts(self) -> (String, i64, Vec<Band>) {
        let day = |d: Whole<0, 6>| u8::try_from(d.get()).ok();
        let bands = self.bands.take().into_iter().map(|Obj(b)| Band {
            from: b.from.get(),
            to: b.to.get(),
            hourly_rate: b.hourly_rate.get(),
            days: b.days.take().into_iter().filter_map(day).collect(),
        });
        (self.zone.take(), self.hourly_rate.get(), bands.collect())
    }
}

#[derive(Deserialize)]
pub struct Zone {
    pub zone: Text<1, 30>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    name: Text<1, 60>,
    #[serde(default)]
    zone: Text<0, 30>,
    #[serde(deserialize_with = "named")]
    minutes: Option<Minutes>,
    #[serde(deserialize_with = "named")]
    until_minute: Option<Minute>,
    price: Money,
    sale_from: Option<Minute>,
    sale_to: Option<Minute>,
}

impl From<Package> for NewPackage {
    fn from(p: Package) -> Self {
        Self {
            name: p.name.take(),
            zone: p.zone.take(),
            minutes: p.minutes.map(Whole::get),
            until_minute: p.until_minute.map(Whole::get),
            price: p.price.get(),
            sale_from: p.sale_from.map(Whole::get),
            sale_to: p.sale_to.map(Whole::get),
        }
    }
}

/* ---------- Сессии ---------- */

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Pay {
    cash: Option<Money>,
    card: Option<Money>,
    other: Option<Money>,
    balance: Option<Money>,
}

impl From<Pay> for Payment {
    fn from(p: Pay) -> Self {
        let sum = |m: Option<Money>| m.map_or(0, Whole::get);
        Self { cash: sum(p.cash), card: sum(p.card), other: sum(p.other), balance: sum(p.balance) }
    }
}

#[derive(Deserialize, Clone, Copy)]
#[serde(tag = "mode", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Purchase {
    Time { minutes: Minutes },
    Amount { amount: Sum },
    Package { package_id: Id<PackageId> },
}

impl From<Purchase> for Buy {
    fn from(p: Purchase) -> Self {
        match p {
            Purchase::Time { minutes } => Self::Time { minutes: minutes.get() },
            Purchase::Amount { amount } => Self::Amount { amount: amount.get() },
            Purchase::Package { package_id } => Self::Package { package_id: package_id.get() },
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Quote {
    pub pc_id: Option<Id<PcId>>,
    pub session_id: Option<Id<SessionId>>,
    pub guest_id: Option<Id<GuestId>>,
    pub purchase: Obj<Purchase>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Start {
    pc_id: Id<PcId>,
    #[serde(default)]
    guest_name: Text<0, 80>,
    guest_id: Option<Id<GuestId>>,
    purchase: Option<Obj<Purchase>>,
    #[serde(default)]
    payment: Obj<Pay>,
    booking_id: Option<Id<BookingId>>,
    #[serde(default)]
    ignore_booking: bool,
}

impl From<Start> for NewSession {
    fn from(s: Start) -> Self {
        Self {
            pc_id: s.pc_id.get(),
            guest_name: s.guest_name.take(),
            guest_id: s.guest_id.map(Id::get),
            booking_id: s.booking_id.map(Id::get),
            ignore_booking: s.ignore_booking,
            buy: s.purchase.map(|p| p.0.into()),
            payment: s.payment.0.into(),
        }
    }
}

#[derive(Deserialize)]
pub struct Extend {
    pub purchase: Obj<Purchase>,
    #[serde(default)]
    pub payment: Obj<Pay>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Move {
    pub to_pc_id: Id<PcId>,
    #[serde(default)]
    pub ignore_booking: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stop {
    #[serde(default)]
    pub payment: Obj<Pay>,
    pub refund_to: Option<Part>,
}

#[derive(Deserialize)]
pub struct Adjust {
    pub minutes: Whole<-240, 240>,
    pub reason: Text<0, 200>,
}

#[derive(Deserialize)]
pub struct PauseOffline {
    pub ids: Option<Few<Id<SessionId>, 500>>,
}

/* ---------- Брони ---------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Booking {
    #[serde(default)]
    pc_ids: Few<Id<PcId>, 40>,
    #[serde(default)]
    zone: Text<0, 30>,
    count: Option<Whole<1, 40>>,
    from: Whole<{ i64::MIN }, { i64::MAX }>,
    to: Whole<{ i64::MIN }, { i64::MAX }>,
    guest_id: Option<Id<GuestId>>,
    guest_name: Text<1, 80>,
    #[serde(default)]
    phone: Text<0, 30>,
    #[serde(default)]
    note: Text<0, 200>,
}

impl From<Booking> for NewBooking {
    fn from(b: Booking) -> Self {
        Self {
            pc_ids: b.pc_ids.take().into_iter().map(Id::get).collect(),
            zone: b.zone.take(),
            count: b.count.and_then(|n| usize::try_from(n.get()).ok()).unwrap_or(0),
            from: b.from.get(),
            to: b.to.get(),
            guest_id: b.guest_id.map(Id::get),
            guest_name: b.guest_name.take(),
            phone: b.phone.take(),
            note: b.note.take(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookings {
    hold_before_min: Option<Whole<0, 240>>,
    no_show_min: Option<Whole<0, 240>>,
}

impl Bookings {
    pub fn over(self, was: BookingRules) -> BookingRules {
        BookingRules {
            hold_before_min: self.hold_before_min.map_or(was.hold_before_min, Whole::get),
            no_show_min: self.no_show_min.map_or(was.no_show_min, Whole::get),
        }
    }
}

/* ---------- Бар ---------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BarItem {
    product_id: Id<ProductId>,
    qty: Whole<1, 99>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sale {
    items: Few<Obj<BarItem>, 50>,
    payment: Obj<Pay>,
    session_id: Option<Id<SessionId>>,
    guest_id: Option<Id<GuestId>>,
}

impl From<Sale> for NewSale {
    fn from(s: Sale) -> Self {
        Self {
            items: s.items.take().into_iter().map(|Obj(i)| Item { product_id: i.product_id.get(), qty: i.qty.get() }).collect(),
            payment: s.payment.0.into(),
            session_id: s.session_id.map(Id::get),
            guest_id: s.guest_id.map(Id::get),
        }
    }
}

/* ---------- Гости ---------- */

#[derive(Deserialize)]
pub struct GuestNew {
    name: Text<1, 80>,
    #[serde(default)]
    phone: Text<0, 30>,
    login: Option<Text<0, 20>>,
    #[serde(default)]
    pin: Exact<0, 8>,
    #[serde(default)]
    referrer: Text<0, 30>,
}

impl From<GuestNew> for NewGuest {
    fn from(g: GuestNew) -> Self {
        Self { name: g.name.take(), phone: g.phone.take(), login: g.login.map(Text::take), pin: g.pin.take(), referrer: g.referrer.take() }
    }
}

/// Версия выпуска: числа через точку
fn release<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    let v = Option::<String>::deserialize(d)?;
    if v.as_ref().is_none_or(|v| is_version(v)) { Ok(v) } else { Err(serde::de::Error::custom("версия")) }
}

/// Поле обязано быть, хоть и `null`: пропустить его — ошибка
fn named<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    Option::deserialize(d)
}

/// Поле есть, хоть и `null` («убрать»), — это не то же, что поля нет («не менять»)
fn given<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(d).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestChange {
    name: Option<Text<1, 80>>,
    phone: Option<Text<0, 30>>,
    #[serde(default, deserialize_with = "given")]
    login: Option<Option<Text<0, 20>>>,
    #[serde(default, deserialize_with = "given")]
    pin: Option<Option<Exact<0, 8>>>,
    active: Option<bool>,
    referrer: Option<Text<0, 30>>,
    pub credit_limit: Option<Whole<0, 100_000_000>>,
}

impl From<GuestChange> for GuestEdit {
    fn from(g: GuestChange) -> Self {
        Self {
            name: g.name.map(Text::take),
            phone: g.phone.map(Text::take),
            login: g.login.map(|l| l.map(Text::take)),
            pin: g.pin.map(|p| p.map(Exact::take)),
            active: g.active,
            credit_limit: g.credit_limit.map(Whole::get),
            referrer: g.referrer.map(Text::take),
        }
    }
}

#[derive(Deserialize)]
struct TopUpPay {
    cash: Option<Money>,
    card: Option<Money>,
}

#[derive(Deserialize)]
pub struct TopUp {
    payment: Obj<TopUpPay>,
    #[serde(default)]
    pub note: Text<0, 200>,
    #[serde(default)]
    pub confirmed: bool,
}

impl TopUp {
    pub fn pay(&self) -> Payment {
        let sum = |m: Option<Money>| m.map_or(0, Whole::get);
        Payment { cash: sum(self.payment.0.cash), card: sum(self.payment.0.card), ..Payment::default() }
    }
}

/// Сумма онлайн-пополнения: пределы — сайта
#[derive(Deserialize)]
pub struct OnlineTopup {
    pub amount: Whole<1000, 10_000_000>,
}

#[derive(Deserialize)]
pub struct Rollout {
    /// `null` — остановить раздачу
    #[serde(deserialize_with = "release")]
    pub version: Option<String>,
    #[serde(default)]
    pub auto: bool,
}

/// Шесть цифр с сайта
#[derive(Deserialize)]
pub struct Pair {
    #[serde(deserialize_with = "pair_code")]
    pub code: String,
}

#[derive(Deserialize)]
pub struct Credit {
    pub amount: Option<Whole<1, 100_000_000>>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum PayBy {
    Cash,
    Card,
}

impl From<PayBy> for Part {
    fn from(p: PayBy) -> Self {
        match p {
            PayBy::Cash => Self::Cash,
            PayBy::Card => Self::Card,
        }
    }
}

#[derive(Deserialize)]
pub struct Payout {
    pub amount: Sum,
    pub method: PayBy,
    #[serde(default)]
    pub note: Text<0, 200>,
}

/* ---------- Правила клуба ---------- */

#[derive(Deserialize)]
struct Step<const PERCENT: i64> {
    from: Sum,
    percent: Whole<1, PERCENT>,
}

fn tiers<const P: i64, const N: usize>(list: Few<Obj<Step<P>>, N>) -> Vec<Tier> {
    list.take().into_iter().map(|Obj(s)| Tier { from: s.from.get(), percent: s.percent.get() }).collect()
}

#[derive(Deserialize)]
pub struct Bonus {
    tiers: Few<Obj<Step<100>>, 5>,
}

impl Bonus {
    pub fn take(self) -> Vec<Tier> {
        tiers(self.tiers)
    }
}

#[derive(Deserialize)]
pub struct Discounts {
    tiers: Option<Few<Obj<Step<50>>, 8>>,
    packages: Option<bool>,
    /// `null` — считать за всё время
    #[serde(default, deserialize_with = "given")]
    since: Option<Option<Whole<0, { i64::MAX }>>>,
}

impl Discounts {
    pub fn over(self, was: DiscountRules) -> DiscountRules {
        DiscountRules {
            tiers: self.tiers.map_or(was.tiers, tiers),
            packages: self.packages.unwrap_or(was.packages),
            since: self.since.map_or(was.since, |s| s.map(Whole::get)),
        }
    }
}

type Gift = Whole<0, 10_000_000>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Referral {
    inviter_bonus: Option<Gift>,
    friend_bonus: Option<Gift>,
    min_topup: Option<Gift>,
}

impl Referral {
    pub fn over(self, was: ReferralRules) -> ReferralRules {
        ReferralRules {
            inviter_bonus: self.inviter_bonus.map_or(was.inviter_bonus, Whole::get),
            friend_bonus: self.friend_bonus.map_or(was.friend_bonus, Whole::get),
            min_topup: self.min_topup.map_or(was.min_topup, Whole::get),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Guests {
    min_topup: Option<Gift>,
    confirm_topup: Option<Whole<0, 100_000_000>>,
    expire_days: Option<Whole<0, 3650>>,
    login_idle_sec: Option<Whole<0, 3600>>,
    monitor_off_min: Option<Whole<0, 720>>,
    rules_text: Option<Exact<0, 4000>>,
}

impl Guests {
    pub fn over(self, was: GuestRules) -> GuestRules {
        GuestRules {
            min_topup: self.min_topup.map_or(was.min_topup, Whole::get),
            confirm_topup: self.confirm_topup.map_or(was.confirm_topup, Whole::get),
            expire_days: self.expire_days.map_or(was.expire_days, Whole::get),
            login_idle_sec: self.login_idle_sec.map_or(was.login_idle_sec, Whole::get),
            monitor_off_min: self.monitor_off_min.map_or(was.monitor_off_min, Whole::get),
            rules_text: self.rules_text.map_or(was.rules_text, Exact::take),
        }
    }
}

#[derive(Deserialize)]
pub struct RightsChange {
    revenue: Option<bool>,
    payout: Option<bool>,
    free: Option<bool>,
    fine: Option<bool>,
    credit: Option<bool>,
    collect: Option<bool>,
}

impl RightsChange {
    pub fn over(&self, was: Rights) -> Rights {
        Rights {
            revenue: self.revenue.unwrap_or(was.revenue),
            payout: self.payout.unwrap_or(was.payout),
            free: self.free.unwrap_or(was.free),
            fine: self.fine.unwrap_or(was.fine),
            credit: self.credit.unwrap_or(was.credit),
            collect: self.collect.unwrap_or(was.collect),
        }
    }
}

/* ---------- Смена и сотрудники ---------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftOpen {
    pub cash_start: Money,
}

#[derive(Deserialize)]
pub struct Collect {
    pub amount: Sum,
    #[serde(default)]
    pub note: Text<0, 200>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftClose {
    pub cash_counted: Money,
    #[serde(default)]
    pub note: Text<0, 300>,
}

#[derive(Deserialize)]
pub struct StaffNew {
    login: Text<0, 30>,
    name: Text<0, 60>,
    password: Exact<6, 200>,
    role: Role,
}

impl From<StaffNew> for NewStaff {
    fn from(s: StaffNew) -> Self {
        Self { login: s.login.take(), name: s.name.take(), password: s.password.take(), role: s.role }
    }
}

#[derive(Deserialize)]
pub struct StaffChange {
    name: Option<Text<0, 60>>,
    role: Option<Role>,
    active: Option<bool>,
    password: Option<Exact<6, 200>>,
}

impl From<StaffChange> for StaffEdit {
    fn from(s: StaffChange) -> Self {
        Self { name: s.name.map(Text::take), role: s.role, active: s.active, password: s.password.map(Exact::take) }
    }
}

#[derive(Deserialize)]
pub struct Restore {
    pub name: Exact<0, 80>,
}
