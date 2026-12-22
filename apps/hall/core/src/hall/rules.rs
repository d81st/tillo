//! Правила клуба для гостей: бонус за пополнение, скидка по тратам, «приведи друга», условия аккаунта.

use rusqlite::Connection;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::ids::GuestId;
use super::money::grouped;
use super::pcs::every;
use super::{About, By, Hall, log, one, run, trim};
use crate::billing::ROUND_TO;
use crate::db::Tx;
use crate::errors::{Code, Error, Result};

/// Ступень: с суммы `from` — `percent` процентов
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tier {
    pub from: i64,
    pub percent: i64,
}

/// Скидка по накопленным тратам
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DiscountRules {
    pub tiers: Vec<Tier>,
    /// Действует и на пакеты
    pub packages: bool,
    /// Траты считаются с этого момента; пусто — за всё время
    pub since: Option<i64>,
}

/// «Приведи друга»: бонус обоим на первое пополнение друга от `min_topup`
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ReferralRules {
    pub inviter_bonus: i64,
    pub friend_bonus: i64,
    pub min_topup: i64,
}

/// Условия аккаунта и экран входа; нули — «не действует»
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GuestRules {
    pub min_topup: i64,
    /// С этой суммы кассир подтверждает пополнение отдельно
    pub confirm_topup: i64,
    /// Через сколько дней без активности вход закрывается
    pub expire_days: i64,
    pub login_idle_sec: i64,
    pub monitor_off_min: i64,
    pub rules_text: String,
}

impl Default for GuestRules {
    fn default() -> Self {
        Self { min_topup: 0, confirm_topup: 0, expire_days: 0, login_idle_sec: 60, monitor_off_min: 0, rules_text: String::new() }
    }
}

impl GuestRules {
    /// Подпись текста правил: сменился текст — гости соглашаются заново; пусто — правил нет
    pub(super) fn hash(&self) -> String {
        if self.rules_text.is_empty() {
            return String::new();
        }
        Sha256::digest(&self.rules_text)[..8].iter().map(|b| format!("{b:02x}")).collect()
    }
}

pub(super) fn load<T: DeserializeOwned + Default>(c: &Connection, key: &str) -> Result<T> {
    let raw: Option<String> = one(c, "SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))?;
    raw.map_or_else(|| Ok(T::default()), |v| serde_json::from_str(&v).map_err(|_| Error::hall(Code::Broken, format!("Настройка {key} в базе испорчена"))))
}

pub(super) fn save(c: &Tx, key: &str, value: &Value) -> Result<()> {
    run(c, "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", (key, value.to_string()))?;
    Ok(())
}

pub(super) fn guest_rules(c: &Connection) -> Result<GuestRules> {
    load(c, "guestRules")
}

pub(super) fn referral_rules(c: &Connection) -> Result<ReferralRules> {
    load(c, "referralRules")
}

pub(super) fn discount_rules(c: &Connection) -> Result<DiscountRules> {
    load(c, "discountRules")
}

/// Ступени по возрастанию: не больше `max`, без повторов сумм, процент от 1 до `percent`
fn sorted(tiers: &[Tier], max: usize, percent: i64) -> Option<Vec<Tier>> {
    let mut t = tiers.to_vec();
    t.sort_by_key(|x| x.from);
    let ok = t.len() <= max && t.iter().all(|x| x.from >= 1 && (1..=percent).contains(&x.percent)) && t.windows(2).all(|w| w[0].from != w[1].from);
    ok.then_some(t)
}

/// Бонус за пополнение: самая высокая подходящая ступень, вниз до 100 сум
pub(super) fn bonus_for(c: &Connection, amount: i64) -> Result<i64> {
    let tiers: Vec<Tier> = load(c, "bonusTiers")?;
    let tier = tiers.iter().filter(|t| amount >= t.from).max_by_key(|t| t.from);
    Ok(tier.map_or(0, |t| amount * t.percent / (100 * ROUND_TO) * ROUND_TO))
}

/// Сколько гость потратил на время с даты правил скидок
pub(super) fn spent_by(c: &Connection, guest: GuestId) -> Result<i64> {
    let since = discount_rules(c)?.since.unwrap_or(0);
    let sql = "SELECT COALESCE(SUM(charge), 0) FROM sessions WHERE guest_id = ?1 AND status = 'done' AND started_at >= ?2";
    Ok(one(c, sql, (guest, since), |r| r.get(0))?.unwrap_or(0))
}

/// Скидка гостя сейчас, %; разовому гостю — нет
pub(super) fn discount_for(c: &Connection, guest: Option<GuestId>) -> Result<i64> {
    let Some(guest) = guest else { return Ok(0) };
    let tiers = discount_rules(c)?.tiers;
    if tiers.is_empty() {
        return Ok(0);
    }
    let spent = spent_by(c, guest)?;
    Ok(tiers.iter().filter(|t| spent >= t.from).map(|t| t.percent).max().unwrap_or(0))
}

/// Пополнение не меньше минимума клуба
pub(super) fn check_min_topup(c: &Connection, amount: i64) -> Result<()> {
    let min = guest_rules(c)?.min_topup;
    if min > 0 && amount < min {
        Err(Error::hall(Code::TopupMin, format!("Минимальная сумма пополнения — {} сум", grouped(min, ' '))))
    } else {
        Ok(())
    }
}

impl Hall {
    /// Хватает ли суммы до минимума клуба — до того, как просить у сайта ссылку на оплату
    pub fn check_topup(&self, amount: i64) -> Result<()> {
        check_min_topup(self.read(), amount)
    }

    pub fn set_bonus_tiers(&mut self, by: By, tiers: &[Tier]) -> Result<Vec<Tier>> {
        self.write(|c| {
            let tiers = sorted(tiers, 5, 100).ok_or_else(|| {
                Error::hall(Code::Validation, "Бонус: сумма пополнения — больше нуля и без повторов, процент — от 1 до 100, не больше пяти ступеней")
            })?;
            save(c, "bonusTiers", &json!(tiers))?;
            log(c, by, "bonus.rules", About::default(), &json!({ "tiers": tiers }))?;
            Ok((tiers, vec![]))
        })
    }

    pub fn set_discount_rules(&mut self, by: By, rules: &DiscountRules) -> Result<DiscountRules> {
        self.write(|c| {
            let tiers = sorted(&rules.tiers, 8, 50).ok_or_else(|| {
                Error::hall(Code::Validation, "Скидки: потрачено — больше нуля и без повторов, процент — от 1 до 50, не больше восьми ступеней")
            })?;
            let next = DiscountRules { tiers, ..rules.clone() };
            save(c, "discountRules", &json!(next))?;
            log(c, by, "discount.rules", About::default(), &json!(next))?;
            Ok((next, vec![]))
        })
    }

    pub fn set_referral_rules(&mut self, by: By, rules: ReferralRules) -> Result<ReferralRules> {
        self.write(|c| {
            if ![rules.inviter_bonus, rules.friend_bonus, rules.min_topup].iter().all(|v| (0..=10_000_000).contains(v)) {
                return Err(Error::hall(Code::Validation, "Суммы — целое число сумов, не больше 10 000 000"));
            }
            save(c, "referralRules", &json!(rules))?;
            log(c, by, "referral.rules", About::default(), &json!(rules))?;
            Ok((rules, vec![]))
        })
    }

    pub fn set_guest_rules(&mut self, by: By, rules: &GuestRules) -> Result<GuestRules> {
        self.write(|c| {
            let invalid = |text: &str| Err(Error::hall(Code::Validation, text));
            let r = GuestRules { rules_text: trim(&rules.rules_text.replace("\r\n", "\n")).to_owned(), ..rules.clone() };
            let chars = r.rules_text.encode_utf16().count();
            if !(0..=10_000_000).contains(&r.min_topup) || !(0..=100_000_000).contains(&r.confirm_topup) {
                return invalid("Суммы пополнения — целое число сумов");
            }
            if r.confirm_topup > 0 && r.confirm_topup < r.min_topup {
                return invalid("Сумма для подтверждения не может быть меньше минимальной");
            }
            if !(0..=3650).contains(&r.expire_days) {
                return invalid("Срок действия аккаунта — от 1 до 3650 дней, 0 — без срока");
            }
            if !(0..=3600).contains(&r.login_idle_sec) {
                return invalid("Автовыход с экрана входа — до 3600 секунд, 0 — выключен");
            }
            if !(0..=720).contains(&r.monitor_off_min) {
                return invalid("Гашение монитора — до 720 минут, 0 — выключено");
            }
            if chars > 4000 {
                return invalid("Правила клуба — не длиннее 4000 знаков");
            }
            save(c, "guestRules", &json!(r))?;
            let mut said = json!(r);
            said["rulesText"] = json!(if chars > 0 { format!("{chars} знаков") } else { String::new() });
            log(c, by, "guest.rules", About::default(), &said)?;
            Ok((r, every(c)?))
        })
    }
}
