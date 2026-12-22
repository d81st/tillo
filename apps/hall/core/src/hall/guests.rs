//! Аккаунты гостей: карточка, логин и ПИН, срок, согласие с правилами, кто кого привёл. Деньги — в [`super::wallet`].

use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{Connection, Row};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::json;

use super::rules::{GuestRules, Tier, discount_for, discount_rules, guest_rules, spent_by};
use super::sessions::{SessionView, guest_session, view as session_view};
use super::wallet::{Entry, Kind, OpView, ops, post};
use super::{About, By, Hall, all, cut, log, new_ext_id, one, run, trim};
use crate::errors::{Error, Result};

const MAX_FAILED: i64 = 5;
/// Дольше, чем у сотрудников: ПИН короткий, а подбирать его можно прямо с игрового компьютера
const LOCK_MS: i64 = 5 * 60_000;
const DAY_MS: i64 = 86_400_000;
const MAX_CREDIT: i64 = 100_000_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestView {
    pub id: i64,
    pub ext_id: String,
    pub name: String,
    pub phone: String,
    pub login: Option<String>,
    /// ПИН задан — гость может сам сесть за компьютер
    pub has_pin: bool,
    /// Всё, что на балансе, вместе с бонусом
    pub balance: i64,
    /// Из них подарено: тратится на время, деньгами не выдаётся
    pub bonus: i64,
    pub active: bool,
    pub created_at: i64,
    pub last_active_at: i64,
    /// Аккаунт не использовался дольше срока: войти нельзя, пока не продлят или не пополнят
    pub expired: bool,
    pub rules_accepted_at: Option<i64>,
    /// Сколько клуб даёт в долг; назначенное вручную важнее уровня доверия с сайта
    pub credit_limit: i64,
    pub credit_source: Option<&'static str>,
    pub credit_level: String,
    pub debt: i64,
}

impl GuestView {
    /// Деньги гостя: без подаренного
    pub(super) fn money(&self) -> i64 {
        self.balance - self.bonus
    }

    /// Сколько ещё можно дать в долг; закрытому аккаунту — ничего
    pub(super) fn available_credit(&self) -> i64 {
        if self.active { (self.credit_limit - self.debt).max(0) } else { 0 }
    }
}

struct Guest {
    pin_hash: Option<String>,
    failed: i64,
    locked_until: Option<i64>,
    referrer: Option<i64>,
    referral_paid_at: Option<i64>,
    view: GuestView,
}

const SELECT: &str = "SELECT g.*, (SELECT MAX(at) FROM guest_ops WHERE guest_id = g.id AND kind <> 'import') AS last_op,
    (SELECT MAX(started_at) FROM sessions WHERE guest_id = g.id) AS last_session FROM guests g";

impl Guest {
    fn from_row(r: &Row, rules: &GuestRules, now: i64) -> rusqlite::Result<Self> {
        let created_at: i64 = r.get("created_at")?;
        let times: [Option<i64>; 3] = [r.get("renewed_at")?, r.get("last_op")?, r.get("last_session")?];
        let last_active_at = times.into_iter().flatten().fold(created_at, i64::max);
        let (manual, cloud): (i64, i64) = (r.get("credit_limit")?, r.get("cloud_limit")?);
        let accepted: Option<String> = r.get("rules_hash")?;
        let hash = rules.hash();
        let pin_hash: Option<String> = r.get("pin_hash")?;
        Ok(Self {
            failed: r.get("failed")?,
            locked_until: r.get("locked_until")?,
            referrer: r.get("referrer_id")?,
            referral_paid_at: r.get("referral_paid_at")?,
            view: GuestView {
                id: r.get("id")?,
                ext_id: r.get("ext_id")?,
                name: r.get("name")?,
                phone: r.get("phone")?,
                login: r.get("login")?,
                has_pin: pin_hash.as_deref().is_some_and(|p| !p.is_empty()),
                balance: r.get("balance")?,
                bonus: r.get("bonus")?,
                active: r.get("active")?,
                created_at,
                last_active_at,
                expired: rules.expire_days > 0 && now - last_active_at > rules.expire_days * DAY_MS,
                rules_accepted_at: if !hash.is_empty() && accepted.as_deref() == Some(&hash) { r.get("rules_at")? } else { None },
                credit_limit: if manual > 0 { manual } else { cloud },
                credit_source: if manual > 0 { Some("manual") } else { (cloud > 0).then_some("site") },
                credit_level: if manual > 0 { String::new() } else { r.get("cloud_level")? },
                debt: r.get("debt")?,
            },
            pin_hash,
        })
    }
}

fn find(c: &Connection, tail: &str, p: impl rusqlite::Params, now: i64) -> Result<Vec<Guest>> {
    let rules = guest_rules(c)?;
    all(c, &format!("{SELECT} {tail}"), p, |r| Guest::from_row(r, &rules, now))
}

fn row(c: &Connection, id: i64, now: i64) -> Result<Guest> {
    find(c, "WHERE g.id = ?1", [id], now)?.pop().ok_or_else(|| Error::hall("NOT_FOUND", "Гость не найден"))
}

fn by_login(c: &Connection, login: &str, now: i64) -> Result<Option<Guest>> {
    Ok(find(c, "WHERE g.login = ?1", [login], now)?.pop())
}

pub(super) fn guest(c: &Connection, id: i64, now: i64) -> Result<GuestView> {
    Ok(row(c, id, now)?.view)
}

/// Кто привёл и выплачены ли уже бонусы
pub(super) fn referral_of(c: &Connection, id: i64, now: i64) -> Result<(Option<i64>, bool)> {
    let g = row(c, id, now)?;
    Ok((g.referrer, g.referral_paid_at.is_some()))
}

fn lower(s: &str) -> String {
    trim(s).to_lowercase()
}

fn digits(s: &str) -> String {
    s.chars().filter(char::is_ascii_digit).collect()
}

/// Телефон — как ввели, без лишнего: цифры и плюс
fn clean_phone(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit() || *c == '+').take(20).collect()
}

fn derive(pin: &str, salt: &[u8], len: usize) -> Option<Vec<u8>> {
    let mut out = vec![0; len];
    // Те же настройки, что у scryptSync в Node.js: N = 2^14, r = 8, p = 1
    let params = scrypt::Params::new(14, 8, 1, 32).ok()?;
    scrypt::scrypt(pin.as_bytes(), salt, &params, &mut out).ok()?;
    Some(out)
}

fn hash_pin(pin: &str) -> Result<String> {
    let mut salt = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let hash = derive(pin, &salt, 32).ok_or_else(|| Error::hall("BROKEN", "ПИН не сохранился"))?;
    Ok(format!("s1:{}:{}", STANDARD.encode(salt), STANDARD.encode(hash)))
}

fn pin_matches(stored: Option<&str>, pin: &str) -> bool {
    let check = || {
        let mut p = stored?.split(':');
        let (v, salt, hash) = (p.next()?, p.next()?, p.next()?);
        let want = STANDARD.decode(hash).ok()?;
        let got = derive(pin, &STANDARD.decode(salt).ok()?, want.len())?;
        // Сравнение за одно и то же время, сколько бы байтов ни совпало
        Some(v == "s1" && !want.is_empty() && got.iter().zip(&want).fold(0, |d, (a, b)| d | (a ^ b)) == 0)
    };
    check().unwrap_or(false)
}

fn check_name(name: &str) -> Result<String> {
    let name = cut(trim(name), 80);
    if name.is_empty() { Err(Error::hall("VALIDATION", "Укажите имя гостя")) } else { Ok(name) }
}

fn check_login(c: &Connection, login: Option<&str>, except: i64) -> Result<Option<String>> {
    let l = lower(login.unwrap_or(""));
    if l.is_empty() {
        return Ok(None);
    }
    if !(3..=20).contains(&l.len()) || !l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_.-".contains(&b)) {
        return Err(Error::hall("VALIDATION", "Логин гостя — от 3 до 20 символов: латиница, цифры и _ . -"));
    }
    match one(c, "SELECT 1 FROM guests WHERE login = ?1 AND id <> ?2", (&l, except), |_| Ok(()))? {
        Some(()) => Err(Error::hall("DUPLICATE", format!("Логин «{l}» уже занят"))),
        None => Ok(Some(l)),
    }
}

fn check_pin(pin: &str) -> Result<String> {
    if (4..=8).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit()) {
        hash_pin(pin)
    } else {
        Err(Error::hall("VALIDATION", "ПИН — от 4 до 8 цифр"))
    }
}

fn need_login() -> Error {
    Error::hall("VALIDATION", "ПИН задаётся вместе с логином")
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct NewGuest {
    pub name: String,
    pub phone: String,
    pub login: Option<String>,
    pub pin: String,
    /// Логин или телефон того, кто привёл
    pub referrer: String,
}

/// Что поменять в карточке; пусто — оставить как было
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GuestEdit {
    pub name: Option<String>,
    pub phone: Option<String>,
    /// `Some(None)` — убрать логин
    #[serde(deserialize_with = "given")]
    pub login: Option<Option<String>>,
    /// `Some(None)` — убрать ПИН: гость больше не входит сам
    #[serde(deserialize_with = "given")]
    pub pin: Option<Option<String>>,
    pub active: Option<bool>,
    pub credit_limit: Option<i64>,
    pub referrer: Option<String>,
}

/// Поле есть, хоть и `null`, — это не то же, что поля нет
fn given<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Option<Option<String>>, D::Error> {
    Option::deserialize(d).map(Some)
}

/// Гость, каким его помнит сайт, — после переустановки кассы
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteGuest {
    pub ext_id: String,
    pub name: String,
    #[serde(default)]
    pub phone: String,
    pub balance: i64,
}

/// Лимит долга по уровню доверия с сайта
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteCredit {
    pub ext_id: String,
    pub level: String,
    pub limit: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Named {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Referral {
    pub referrer: Option<Named>,
    pub paid: bool,
    pub invited: i64,
    pub paid_friends: i64,
    pub earned: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Discount {
    pub percent: i64,
    pub spent: i64,
    /// Следующая ступень
    pub next: Option<Tier>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GuestCard {
    pub guest: GuestView,
    pub session: Option<SessionView>,
    pub ops: Vec<OpView>,
    pub referral: Referral,
    pub discount: Discount,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    #[serde(flatten)]
    pub guest: GuestView,
    /// За каким компьютером играет
    pub pc_name: Option<String>,
}

/// Найти того, кто привёл: логин или телефон (от 7 цифр). Номер, подходящий нескольким, — отказ, а не первый попавшийся
fn find_referrer(c: &Connection, text: &str, now: i64) -> Result<Option<GuestView>> {
    if let Some(g) = by_login(c, &text.to_lowercase(), now)? {
        return Ok(Some(g.view));
    }
    let d = digits(text);
    if d.len() < 7 {
        return Ok(None);
    }
    // Телефон в базе может быть с кодом страны, а называют его без кода — сверяем по концу номера
    let mut found = find(c, "", [], now)?;
    found.retain(|g| {
        let p = digits(&g.view.phone);
        p.len() >= 7 && (p.ends_with(&d) || d.ends_with(&p))
    });
    if found.len() > 1 {
        return Err(Error::hall("AMBIGUOUS", format!("Этот номер подходит нескольким гостям ({}) — введите его целиком или назовите логин", found.len())));
    }
    Ok(found.pop().map(|g| g.view))
}

fn set_referrer(c: &Connection, id: i64, referrer: Option<&GuestView>, now: i64) -> Result<()> {
    let g = row(c, id, now)?;
    if g.referral_paid_at.is_some_and(|at| at != 0) {
        return Err(Error::hall("REFERRAL_PAID", "Бонусы за этого друга уже выплачены — менять нельзя"));
    }
    if let Some(r) = referrer {
        if r.id == id {
            return Err(Error::hall("VALIDATION", "Нельзя назвать себя"));
        }
        if !r.active {
            return Err(Error::hall("GUEST_OFF", "Аккаунт пригласившего закрыт"));
        }
        // Бонусы — за нового гостя: иначе на знакомого можно записать всех, кто ходит в клуб давно
        let paid = "SELECT 1 FROM guest_ops WHERE guest_id = ?1 AND kind = 'topup' AND cash + card + other > 0";
        if g.referrer != Some(r.id) && one(c, paid, [id], |_| Ok(()))?.is_some() {
            return Err(Error::hall("NOT_NEW_GUEST", "Гость уже пополнял баланс — пригласившего называют до первого пополнения"));
        }
    }
    run(c, "UPDATE guests SET referrer_id = ?1 WHERE id = ?2", (referrer.map(|r| r.id), id))?;
    Ok(())
}

/// Кассир назвал, кто привёл гостя; пусто — убрать
fn name_referrer(c: &Connection, by: By, id: i64, text: &str) -> Result<()> {
    let text = trim(text);
    if text.is_empty() {
        return set_referrer(c, id, None, by.now);
    }
    let r = find_referrer(c, text, by.now)?.ok_or_else(|| Error::hall("NOT_FOUND", format!("Гость с логином или телефоном «{text}» не найден")))?;
    set_referrer(c, id, Some(&r), by.now)?;
    log(c, by, "guest.referrer", About::default(), &json!({ "guest": guest(c, id, by.now)?.name, "referrer": r.name }))
}

fn referral(c: &Connection, g: &Guest) -> Result<Referral> {
    let referrer = match g.referrer {
        Some(id) => one(c, "SELECT id, name FROM guests WHERE id = ?1", [id], |r| Ok(Named { id: r.get(0)?, name: r.get(1)? }))?,
        None => None,
    };
    let sql = "SELECT COUNT(*), COALESCE(SUM(referral_paid_at IS NOT NULL), 0) FROM guests WHERE referrer_id = ?1";
    let (invited, paid_friends) = one(c, sql, [g.view.id], |r| Ok((r.get(0)?, r.get(1)?)))?.unwrap_or((0, 0));
    let sql = "SELECT COALESCE(SUM(amount), 0) FROM guest_ops WHERE guest_id = ?1 AND note LIKE 'Бонус за друга%'";
    Ok(Referral { referrer, paid: g.referral_paid_at.is_some(), invited, paid_friends, earned: one(c, sql, [g.view.id], |r| r.get(0))?.unwrap_or(0) })
}

/// Вход гостя: логин и ПИН. Счётчик неверных попыток записывается и при отказе, поэтому отказ — внутри `Ok`
fn verify(c: &Connection, login: &str, pin: &str, now: i64) -> Result<Result<GuestView>> {
    let found = by_login(c, &lower(login), now)?;
    let Some(g) = found else {
        return Ok(Err(Error::hall("BAD_LOGIN", "Неверный логин или ПИН")));
    };
    let set = |failed: i64, until: Option<i64>| run(c, "UPDATE guests SET failed = ?1, locked_until = ?2 WHERE id = ?3", (failed, until, g.view.id));
    if g.locked_until.is_some_and(|t| t > now) {
        return Ok(Err(Error::hall("LOCKED", "Слишком много неверных ПИН — подождите пять минут или подойдите к администратору")));
    }
    if !g.view.active || !pin_matches(g.pin_hash.as_deref(), pin) {
        if g.failed + 1 >= MAX_FAILED {
            set(0, Some(now + LOCK_MS))?
        } else {
            set(g.failed + 1, None)?
        };
        return Ok(Err(Error::hall("BAD_LOGIN", "Неверный логин или ПИН")));
    }
    if g.failed != 0 || g.locked_until.is_some() {
        set(0, None)?;
    }
    Ok(Ok(g.view))
}

impl Hall {
    /// Завести гостя: не нашёлся пригласивший — не заводится и гость, иначе повтор создал бы второго
    pub fn add_guest(&mut self, by: By, p: &NewGuest) -> Result<GuestView> {
        self.write(|c| {
            let name = check_name(&p.name)?;
            let login = check_login(c, p.login.as_deref(), 0)?;
            let pin = if p.pin.is_empty() { None } else { Some(check_pin(&p.pin)?) };
            if pin.is_some() && login.is_none() {
                return Err(need_login());
            }
            run(
                c,
                "INSERT INTO guests (ext_id, name, phone, login, pin_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                (new_ext_id(), &name, clean_phone(&p.phone), login, pin, by.now),
            )?;
            let id = c.last_insert_rowid();
            let made = guest(c, id, by.now)?;
            if !p.referrer.is_empty() {
                name_referrer(c, by, id, &p.referrer)?;
            }
            log(c, by, "guest.add", About::default(), &json!({ "guest": name }))?;
            Ok((made, vec![]))
        })
    }

    /// Правка карточки: всё или ничего, вместе с журналом — сменить ПИН без следа нельзя
    pub fn edit_guest(&mut self, by: By, id: i64, p: &GuestEdit) -> Result<GuestView> {
        self.write(|c| {
            let cur = row(c, id, by.now)?;
            let name = p.name.as_deref().map_or(Ok(cur.view.name), check_name)?;
            let login = match &p.login {
                Some(l) => check_login(c, l.as_deref(), id)?,
                None => cur.view.login,
            };
            let pin = match &p.pin {
                Some(None) => None,
                Some(Some(pin)) if !pin.is_empty() => Some(check_pin(pin)?),
                _ => cur.pin_hash,
            };
            if pin.is_some() && login.is_none() {
                return Err(need_login());
            }
            let active = p.active.unwrap_or(cur.view.active);
            run(
                c,
                "UPDATE guests SET name = ?1, phone = ?2, login = ?3, pin_hash = ?4, active = ?5, failed = 0, locked_until = NULL WHERE id = ?6",
                (&name, p.phone.as_deref().map_or(cur.view.phone, clean_phone), &login, pin, active, id),
            )?;
            if let Some(limit) = p.credit_limit {
                if !(0..=MAX_CREDIT).contains(&limit) {
                    return Err(Error::hall("VALIDATION", "Лимит долга — целое число сумов от 0 до 100 000 000"));
                }
                run(c, "UPDATE guests SET credit_limit = ?1 WHERE id = ?2", (limit, id))?;
                log(c, by, "guest.credit_limit", About::default(), &json!({ "guest": name, "limit": limit }))?;
            }
            if let Some(text) = &p.referrer {
                name_referrer(c, by, id, text)?;
            }
            if p.pin.is_some() || p.active.is_some() || p.login.is_some() {
                log(c, by, "guest.access", About::default(), &json!({ "guest": name, "pin": p.pin.is_some(), "active": active }))?;
            }
            Ok((guest(c, id, by.now)?, vec![]))
        })
    }

    /// Администратор продлил аккаунт: срок считается заново
    pub fn renew_guest(&mut self, by: By, id: i64) -> Result<GuestView> {
        self.write(|c| {
            let name = row(c, id, by.now)?.view.name;
            run(c, "UPDATE guests SET renewed_at = ?1 WHERE id = ?2", (by.now, id))?;
            log(c, by, "guest.renew", About::default(), &json!({ "guest": name }))?;
            Ok((guest(c, id, by.now)?, vec![]))
        })
    }

    /// Проверить логин и ПИН, срок и согласие с правилами — всё, что решается до самой сессии
    pub(super) fn admit(&mut self, now: i64, pc: i64, login: &str, pin: &str, accept_rules: bool) -> Result<GuestView> {
        let g = self.write(|c| Ok((verify(c, login, pin, now)?, vec![])))??;
        let rules = guest_rules(self.read())?;
        if g.expired {
            return Err(Error::hall("EXPIRED", format!("Аккаунт не использовался больше {} дн. и закрыт — подойдите к администратору", rules.expire_days)));
        }
        if !rules.rules_text.is_empty() && g.rules_accepted_at.is_none() {
            if !accept_rules {
                return Err(Error::hall("RULES_REQUIRED", "Нужно согласие с правилами клуба"));
            }
            self.write(|c| {
                run(c, "UPDATE guests SET rules_hash = ?1, rules_at = ?2 WHERE id = ?3", (rules.hash(), now, g.id))?;
                log(c, By { now, operator: "" }, "guest.rules.accept", About { pc: Some(pc), session: None }, &json!({ "guest": g.name }))?;
                Ok(((), vec![]))
            })?;
        }
        Ok(g)
    }

    /// Лимиты долга с сайта: у кого есть — ставятся, у остальных сбрасываются. Идущие долги не трогаются
    pub fn apply_site_credit(&mut self, list: &[SiteCredit]) -> Result<usize> {
        self.write(|c| {
            run(c, "UPDATE guests SET cloud_limit = 0, cloud_level = '' WHERE cloud_limit <> 0", [])?;
            let mut n = 0;
            for g in list.iter().filter(|g| g.limit > 0) {
                n += run(c, "UPDATE guests SET cloud_limit = ?1, cloud_level = ?2 WHERE ext_id = ?3", (g.limit.min(MAX_CREDIT), cut(&g.level, 40), &g.ext_id))?;
            }
            Ok((n, vec![]))
        })
    }

    /// Гости и балансы с сайта — после переустановки кассы. Добавляются только те, кого здесь нет; ПИН задают заново
    pub fn import_guests(&mut self, now: i64, list: &[SiteGuest]) -> Result<usize> {
        self.write(|c| {
            let mut n = 0;
            for g in list {
                if g.ext_id.is_empty() || one(c, "SELECT 1 FROM guests WHERE ext_id = ?1", [&g.ext_id], |_| Ok(()))?.is_some() {
                    continue;
                }
                let name = cut(if g.name.is_empty() { "Гость" } else { &g.name }, 80);
                run(c, "INSERT INTO guests (ext_id, name, phone, created_at) VALUES (?1, ?2, ?3, ?4)", (cut(&g.ext_id, 64), name, clean_phone(&g.phone), now))?;
                if g.balance > 0 {
                    post(c, By { now, operator: "" }, c.last_insert_rowid(), Kind::Import, g.balance, &Entry { note: "Баланс с сайта", ..Entry::default() })?;
                }
                n += 1;
            }
            Ok((n, vec![]))
        })
    }

    pub fn guest(&self, id: i64, now: i64) -> Result<GuestView> {
        guest(self.read(), id, now)
    }

    /// Поиск по имени, логину или телефону; пусто — все, сначала те, кто был недавно
    pub fn guests(&self, q: &str, limit: usize, now: i64) -> Result<Vec<Listed>> {
        let c = self.read();
        let (needle, d) = (lower(q), digits(q));
        let order = "LEFT JOIN (SELECT guest_id, MAX(id) AS last FROM guest_ops GROUP BY guest_id) o ON o.guest_id = g.id ORDER BY g.active DESC, COALESCE(o.last, 0) DESC, g.id DESC";
        // Фильтр в коде: LOWER() в SQLite не знает кириллицы
        let fits = |g: &GuestView| {
            needle.is_empty()
                || g.name.to_lowercase().contains(&needle)
                || g.login.as_deref().unwrap_or("").contains(&needle)
                || (d.len() >= 3 && digits(&g.phone).contains(&d))
        };
        let playing = "SELECT pc_name FROM sessions WHERE guest_id = ?1 AND status IN ('active', 'paused')";
        find(c, order, [], now)?
            .into_iter()
            .map(|g| g.view)
            .filter(fits)
            .take(limit)
            .map(|guest| Ok(Listed { pc_name: one(c, playing, [guest.id], |r| r.get(0))?, guest }))
            .collect()
    }

    /// Карточка: баланс, идущая сессия, последние движения, друзья и скидка
    pub fn guest_card(&self, id: i64, now: i64) -> Result<GuestCard> {
        let c = self.read();
        let g = row(c, id, now)?;
        let session = guest_session(c, id)?.filter(|s| s.status != "starting").map(|s| session_view(c, s.id, now)).transpose()?;
        let spent = spent_by(c, id)?;
        let next = discount_rules(c)?.tiers.into_iter().find(|t| t.from > spent);
        Ok(GuestCard {
            session,
            ops: ops(c, id, 50)?,
            referral: referral(c, &g)?,
            discount: Discount { percent: discount_for(c, Some(id))?, spent, next },
            guest: g.view,
        })
    }
}
