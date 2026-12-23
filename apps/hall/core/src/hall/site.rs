//! Что касса помнит о связи с сайтом и что ему должна: ключ, очереди, лицензия, выбранный выпуск программы ПК. Сети здесь нет —
//! она в [`crate::net::site`].
//!
//! Ключ приложения лежит в базе закрытым ([`crate::secrets`]): копия базы без файла ключа кассу за другую не выдаст.

use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::ids::{GuestId, TopupId};
use super::prices::SitePackage;
use super::sessions::{Mode, played};
use super::settings::{flag, put};
use super::staff::{SiteStaff, drop_site_staff};
use super::wallet::OnlineTopup;
use super::{About, By, Hall, all, log, one, run, shifts};
use crate::billing::Tariff;
use crate::db::Tx;
use crate::errors::{Code, Error, Result};
use crate::license::{License, LicenseStatus, PublicKey};
use crate::protocol::UpdateOffer;
use crate::secrets::{Sealer, is_sealed};
use crate::time::iso;
use crate::words::words;

words! {
    /// Записи о связи с сайтом в настройках кассы
    pub enum Note {
        Key = "cloud.key",
        App = "cloud.app",
        AppId = "cloud.appId",
        Business = "cloud.business",
        PairedAt = "cloud.pairedAt",
        Revoked = "cloud.revoked",
        LastOkAt = "cloud.lastOkAt",
        /// Что сайт уже знает: список компьютеров и цены кассы
        PcsHash = "cloud.pcsHash",
        PricesHash = "cloud.pricesHash",
        /// Что касса уже забрала: прайс, товары, сотрудники
        PricesVersion = "cloud.pricesVersion",
        ProductsHash = "cloud.productsHash",
        StaffHash = "cloud.staffHash",
    }
}

/// Действующее подключение. `stored` — запись ключа в базе: по ней видно, что с тех пор кассу не подключили заново
#[derive(Clone, PartialEq, Eq)]
pub struct SiteKey {
    stored: String,
    pub key: String,
}

/// Чем ответил сайт на код подключения
#[derive(Debug, Clone, Deserialize)]
pub struct SiteLink {
    pub key: String,
    pub app: PairedApp,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedApp {
    pub id: Option<i64>,
    pub name: String,
    pub business_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteView {
    pub linked: bool,
    /// Сайт отключил эту кассу — подключать заново
    pub revoked: bool,
    pub app: String,
    pub business: String,
    pub paired_at: Option<i64>,
    /// Когда последний раз прошёл полный обмен
    pub last_ok_at: Option<i64>,
    #[serde(flatten)]
    pub owed: Owed,
}

/// Сколько сайт ещё не получил и сколько отклонил
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Owed {
    pub pending: i64,
    pub rejected: i64,
}

/// Отклонённое сайтом — для кассира
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Rejected {
    pub key: String,
    pub title: String,
    pub at: Option<i64>,
    pub amount: i64,
    pub error: String,
}

/// Ответ сайта на пачку
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Verdict {
    pub accepted: Vec<String>,
    pub duplicates: Vec<String>,
    pub rejected: Vec<Refused>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Refused {
    pub ext_id: String,
    pub error: String,
}

impl Verdict {
    /// Сайт не сказал ничего ни об одной записи — повторять пачку сейчас незачем
    pub fn is_silent(&self) -> bool {
        self.accepted.is_empty() && self.duplicates.is_empty() && self.rejected.is_empty()
    }
}

/// Заявка на онлайн-пополнение, как её описывает сайт
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteTopup {
    pub id: TopupId,
    pub guest_ext_id: String,
    pub amount: i64,
    pub status: String,
    pub pay_url: String,
    pub expires_at: Option<String>,
    pub applied: bool,
    pub test: bool,
}

/// Прайс сайта целиком
#[derive(Debug, Clone, Deserialize)]
pub struct SitePrices {
    pub version: i64,
    pub tariffs: Vec<Tariff>,
    pub packages: Vec<SitePackage>,
}

/// Лицензия, как её отдаёт сайт; `configured: false` — лицензий он не выдаёт
#[derive(Debug, Clone, Deserialize)]
pub struct SiteLicense {
    pub configured: bool,
    pub payload: Option<String>,
    pub signature: Option<String>,
}

/// Какой выпуск программы ПК раздаём; `auto` — ставить, как только компьютер свободен
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rollout {
    pub version: String,
    pub auto: bool,
}

/* ============================== Очереди ============================== */

/// Что касса должна сайту. Порядок важен: гостя сайт узнаёт из пополнений раньше, чем видит его сессию с баланса
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Queue {
    Topups,
    Sessions,
    BarSales,
    Shifts,
}

impl Queue {
    pub const ALL: [Self; 4] = [Self::Topups, Self::Sessions, Self::BarSales, Self::Shifts];

    /// Таблица и что из неё вообще отправляется. Счёт, отметка, отказ и повтор — одни на всех: забыть очередь нельзя
    fn source(self) -> (&'static str, &'static str) {
        match self {
            Self::Topups => ("guest_ops", "kind IN ('topup', 'payout')"),
            Self::Sessions => ("sessions", "status = 'done'"),
            Self::BarSales => ("bar_sales", "1"),
            Self::Shifts => ("shifts", "status = 'closed'"),
        }
    }

    /// Адрес на сайте, имя списка и сколько за раз
    pub fn address(self) -> (&'static str, &'static str, i64) {
        match self {
            Self::Topups => ("/topups", "topups", 200),
            Self::Sessions => ("/sessions", "sessions", 200),
            Self::BarSales => ("/bar-sales", "sales", 200),
            Self::Shifts => ("/shifts", "shifts", 50),
        }
    }

    fn owed(self, c: &Connection) -> Result<Owed> {
        let (table, what) = self.source();
        let sql =
            format!("SELECT COALESCE(SUM(sync_error IS NULL), 0), COALESCE(SUM(sync_error IS NOT NULL), 0) FROM {table} WHERE {what} AND synced_at IS NULL");
        Ok(one(c, &sql, [], |r| Ok(Owed { pending: r.get(0)?, rejected: r.get(1)? }))?.unwrap_or_default())
    }

    fn batch(self, c: &Connection) -> Result<Vec<Value>> {
        let limit = self.address().2;
        match self {
            Self::Topups => {
                let sql = "SELECT o.ext_id, o.kind = 'topup', o.amount, o.bonus, o.cash, o.card, o.other, o.at, o.balance_after, o.operator, o.note, g.ext_id, g.name, g.phone
                           FROM guest_ops o JOIN guests g ON g.id = o.guest_id
                           WHERE o.kind IN ('topup', 'payout') AND o.synced_at IS NULL AND o.sync_error IS NULL ORDER BY o.id LIMIT ?1";
                all(c, sql, [limit], topup)
            }
            Self::Sessions => {
                let sql = "SELECT s.id, s.ext_id, p.ext_id, s.pc_name, s.started_at, COALESCE(s.ended_at, s.started_at), s.cash, s.card, s.other, s.balance, s.guest_name, s.operator,
                           s.mode, s.zone, g.ext_id, g.phone, s.balance_after
                           FROM sessions s JOIN pcs p ON p.id = s.pc_id LEFT JOIN guests g ON g.id = s.guest_id
                           WHERE s.status = 'done' AND s.synced_at IS NULL AND s.sync_error IS NULL ORDER BY s.id LIMIT ?1";
                let mut out = all(c, sql, [limit], |r| Ok((r.get(0)?, r.get::<_, i64>(5)?, session(r)?)))?;
                for (id, ended, v) in &mut out {
                    v["minutes"] = json!(played(c, *id, *ended)?);
                }
                Ok(out.into_iter().map(|x| x.2).collect())
            }
            Self::BarSales => {
                let sql = "SELECT s.id, s.ext_id, s.at, s.operator, s.pc_name, s.guest_name, g.ext_id, s.total, s.cash, s.card, s.other, s.balance
                           FROM bar_sales s LEFT JOIN guests g ON g.id = s.guest_id WHERE s.synced_at IS NULL AND s.sync_error IS NULL ORDER BY s.id LIMIT ?1";
                let mut out = all(c, sql, [limit], |r| Ok((r.get::<_, i64>(0)?, sale(r)?)))?;
                for (id, v) in &mut out {
                    let items = all(c, "SELECT product_id, name, price, qty FROM bar_items WHERE sale_id = ?1 ORDER BY id", [*id], |r| {
                        Ok(
                            json!({ "productId": r.get::<_, i64>(0)?, "name": r.get::<_, String>(1)?, "price": r.get::<_, i64>(2)?, "qty": r.get::<_, i64>(3)? }),
                        )
                    })?;
                    v["items"] = json!(items);
                }
                Ok(out.into_iter().map(|x| x.1).collect())
            }
            Self::Shifts => {
                let sql = "SELECT id, ext_id FROM shifts WHERE status = 'closed' AND synced_at IS NULL AND sync_error IS NULL ORDER BY id LIMIT ?1";
                all(c, sql, [limit], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))?.into_iter().map(|(id, ext)| Ok(shift(&ext, &shifts::view(c, id)?))).collect()
            }
        }
    }

    fn settle(self, c: &Tx, now: i64, v: &Verdict) -> Result<()> {
        let table = self.source().0;
        for id in v.accepted.iter().chain(&v.duplicates) {
            run(c, &format!("UPDATE {table} SET synced_at = ?1, sync_error = NULL WHERE ext_id = ?2"), (now, id))?;
        }
        for r in &v.rejected {
            let why: String = if r.error.is_empty() { "Отклонено".to_owned() } else { r.error.chars().take(300).collect() };
            run(c, &format!("UPDATE {table} SET sync_error = ?1 WHERE ext_id = ?2 AND synced_at IS NULL"), (why, &r.ext_id))?;
        }
        Ok(())
    }

    fn rejected(self, c: &Connection) -> Result<Vec<Rejected>> {
        let row = |sign: &'static str, title: fn(&Row) -> rusqlite::Result<String>| {
            move |r: &Row| {
                Ok(Rejected {
                    key: format!("{sign}{}", r.get::<_, i64>(0)?),
                    at: r.get(1)?,
                    amount: r.get::<_, Option<i64>>(2)?.unwrap_or(0).abs(),
                    error: r.get(3)?,
                    title: title(r)?,
                })
            }
        };
        match self {
            Self::Topups => all(
                c,
                "SELECT o.id, o.at, o.amount, o.sync_error, o.kind = 'topup', g.name FROM guest_ops o JOIN guests g ON g.id = o.guest_id
                 WHERE o.kind IN ('topup', 'payout') AND o.synced_at IS NULL AND o.sync_error IS NOT NULL ORDER BY o.id DESC LIMIT 50",
                [],
                row("g", |r| Ok(format!("{} · {}", if r.get(4)? { "Пополнение" } else { "Выдача остатка" }, r.get::<_, String>(5)?))),
            ),
            Self::Sessions => all(
                c,
                "SELECT id, ended_at, charge, sync_error, pc_name FROM sessions WHERE status = 'done' AND synced_at IS NULL AND sync_error IS NOT NULL ORDER BY id DESC LIMIT 50",
                [],
                row("s", |r| r.get(4)),
            ),
            Self::BarSales => all(
                c,
                "SELECT s.id, s.at, s.total, s.sync_error, (SELECT GROUP_CONCAT(name, ', ') FROM (SELECT name FROM bar_items WHERE sale_id = s.id ORDER BY id))
                 FROM bar_sales s WHERE s.synced_at IS NULL AND s.sync_error IS NOT NULL ORDER BY s.id DESC LIMIT 50",
                [],
                row("b", |r| Ok(format!("Бар · {}", r.get::<_, Option<String>>(4)?.unwrap_or_default()).chars().take(80).collect())),
            ),
            Self::Shifts => all(
                c,
                "SELECT id, closed_at, cash_counted, sync_error, closed_by FROM shifts WHERE status = 'closed' AND synced_at IS NULL AND sync_error IS NOT NULL ORDER BY id DESC LIMIT 50",
                [],
                row("z", |r| Ok(format!("Смена · {}", r.get::<_, Option<String>>(4)?.unwrap_or_default()))),
            ),
        }
    }
}

fn topup(r: &Row) -> rusqlite::Result<Value> {
    let (is_topup, amount, bonus): (bool, i64, i64) = (r.get(1)?, r.get(2)?, r.get(3)?);
    let mut v = json!({
        "extId": r.get::<_, String>(0)?,
        "kind": if is_topup { "topup" } else { "refund" },
        "guestExtId": r.get::<_, String>(11)?,
        "guestName": r.get::<_, String>(12)?,
        // Сайту — деньги отдельно, бонус отдельно: он сверяет «наличные + карта = сумма»
        "amount": amount.abs() - bonus.abs(),
        "bonus": if is_topup { bonus } else { 0 },
        "cash": r.get::<_, i64>(4)?,
        "card": r.get::<_, i64>(5)?,
        "other": r.get::<_, i64>(6)?,
        "at": iso(r.get(7)?),
        "balanceAfter": r.get::<_, i64>(8)?,
        "operator": r.get::<_, String>(9)?,
        "note": r.get::<_, String>(10)?,
    });
    let phone: String = r.get(13)?;
    if !phone.is_empty() {
        v["guestPhone"] = json!(phone);
    }
    Ok(v)
}

fn session(r: &Row) -> rusqlite::Result<Value> {
    let (cash, card, other, balance): (i64, i64, i64, i64) = (r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?);
    let (mode, zone): (Mode, String) = (r.get(12)?, r.get(13)?);
    let tariff = match (mode, zone.is_empty()) {
        (Mode::Unlimited, true) => "без лимита".to_owned(),
        (Mode::Unlimited, false) => format!("{zone} · без лимита"),
        _ => zone,
    };
    let mut v = json!({
        "extId": r.get::<_, String>(1)?,
        "pcExtId": r.get::<_, String>(2)?,
        "pcName": r.get::<_, String>(3)?,
        "startedAt": iso(r.get(4)?),
        "endedAt": iso(r.get(5)?),
        "amount": cash + card + other + balance,
        "cash": cash,
        "card": card,
        "other": other,
        "customerName": r.get::<_, String>(10)?,
        "operator": r.get::<_, String>(11)?,
        "tariff": tariff,
        "balance": balance,
    });
    if let Some(guest) = r.get::<_, Option<String>>(14)? {
        v["guestExtId"] = json!(guest);
        if let Some(after) = r.get::<_, Option<i64>>(16)? {
            v["balanceAfter"] = json!(after);
        }
        if let Some(phone) = r.get::<_, Option<String>>(15)?.filter(|p| !p.is_empty()) {
            v["customerPhone"] = json!(phone);
        }
    }
    Ok(v)
}

fn sale(r: &Row) -> rusqlite::Result<Value> {
    let short = |i: usize, n: usize| r.get::<_, String>(i).map(|s| s.chars().take(n).collect::<String>());
    let mut v = json!({
        "extId": r.get::<_, String>(1)?,
        "at": iso(r.get(2)?),
        "operator": short(3, 60)?,
        "pcName": short(4, 40)?,
        "guestName": short(5, 80)?,
        "total": r.get::<_, i64>(7)?,
        "cash": r.get::<_, i64>(8)?,
        "card": r.get::<_, i64>(9)?,
        "other": r.get::<_, i64>(10)?,
        "balance": r.get::<_, i64>(11)?,
    });
    if let Some(guest) = r.get::<_, Option<String>>(6)? {
        v["guestExtId"] = json!(guest);
    }
    Ok(v)
}

fn shift(ext_id: &str, v: &shifts::ShiftView) -> Value {
    let short = |s: &str| s.chars().take(60).collect::<String>();
    json!({
        "extId": ext_id,
        "openedAt": iso(v.opened_at),
        "closedAt": iso(v.closed_at.unwrap_or(v.opened_at)),
        "openedBy": short(&v.opened_by),
        "closedBy": short(v.closed_by.as_deref().unwrap_or("")),
        "cashStart": v.cash_start,
        "collected": v.collected,
        "cashExpected": v.cash_expected,
        "cashCounted": v.cash_counted.unwrap_or(0),
        "discrepancy": v.discrepancy.unwrap_or(0),
        "cashNet": v.cash.net,
        "cardNet": v.card.net,
        "otherNet": v.other.net,
        "refunds": v.cash.refunds + v.card.refunds + v.other.refunds,
        "sessions": v.sessions_started,
        "topups": v.topups,
        "payouts": v.payouts,
        "fromBalance": v.from_balance,
        "bonuses": v.bonuses,
        "note": v.note,
    })
}

/* ============================== Зал ============================== */

fn note(c: &Connection, n: Note) -> Result<Option<String>> {
    flag(c, n.name())
}

fn remember(c: &Tx, n: Note, value: Option<&str>) -> Result<()> {
    put(c, n.name(), value)
}

/// Всё, что относилось к прежнему подключению: оно могло быть к другому бизнесу
fn forget_site(c: &Tx) -> Result<()> {
    for n in [
        Note::Key,
        Note::App,
        Note::AppId,
        Note::Business,
        Note::PairedAt,
        Note::Revoked,
        Note::LastOkAt,
        Note::PcsHash,
        Note::PricesHash,
        Note::PricesVersion,
        Note::ProductsHash,
        Note::StaffHash,
    ] {
        remember(c, n, None)?;
    }
    // Цены снова ведёт касса (действующий прайс остаётся), сотрудники сайта больше не входят
    put(c, "pricesFromSite", None)?;
    drop_site_staff(c)
}

impl Hall {
    /// Чем закрывать ключ сайта. Ключ, записанный до закрытия секретов, закрывается сразу
    pub fn with_sealer(mut self, sealer: Sealer) -> Result<Self> {
        let raw = note(self.read(), Note::Key)?.filter(|k| !is_sealed(k));
        if let Some(sealed) = raw.and_then(|k| sealer.seal(&k)) {
            self.write(|c| Ok((remember(c, Note::Key, Some(&sealed))?, vec![])))?;
        }
        self.sealer = Some(sealer);
        Ok(self)
    }

    /// Проверять лицензию этим ключом; пусто — не проверять
    pub fn with_license(mut self, key: Option<PublicKey>) -> Result<Self> {
        self.license = License::new(key, flag(self.read(), "license")?.as_deref());
        Ok(self)
    }

    /* ---------- Подключение ---------- */

    /// Подключена ли касса. Ключ не открывается (база с другого компьютера) — не подключена
    pub fn site_key(&self) -> Result<Option<SiteKey>> {
        let Some(stored) = note(self.read(), Note::Key)? else { return Ok(None) };
        let key = if is_sealed(&stored) { self.sealer.as_ref().and_then(|s| s.open(&stored)) } else { Some(stored.clone()) };
        Ok(key.map(|key| SiteKey { stored, key }))
    }

    /// Подключение всё то же? Ответ прежнего сайта новому подключению не указ
    pub fn still_linked(&self, link: &SiteKey) -> Result<bool> {
        Ok(note(self.read(), Note::Key)?.as_ref() == Some(&link.stored))
    }

    pub fn link_site(&mut self, now: i64, p: &SiteLink) -> Result<()> {
        let key = match &self.sealer {
            Some(s) => s.seal(&p.key).ok_or_else(|| Error::hall(Code::Broken, "Ключ сайта не сохранился"))?,
            None => p.key.clone(),
        };
        self.write(|c| {
            forget_site(c)?;
            remember(c, Note::Key, Some(&key))?;
            remember(c, Note::App, Some(&p.app.name))?;
            remember(c, Note::AppId, Some(&p.app.id.map(|n| n.to_string()).unwrap_or_default()))?;
            remember(c, Note::Business, Some(&p.app.business_name))?;
            remember(c, Note::PairedAt, Some(&now.to_string()))?;
            Ok(((), vec![]))
        })?;
        Ok(())
    }

    pub fn unlink_site(&mut self) -> Result<()> {
        self.write(|c| Ok((forget_site(c)?, vec![])))?;
        self.set_brand(None)
    }

    /// Владелец отключил кассу на сайте: ключ больше не действует. Очередь остаётся. Не тот ключ — ничего не делать: пока шёл
    /// ответ, кассу подключили заново
    pub fn site_revoked(&mut self, link: &SiteKey) -> Result<()> {
        self.write(|c| {
            if note(c, Note::Key)?.as_ref() == Some(&link.stored) {
                remember(c, Note::Key, None)?;
                remember(c, Note::Revoked, Some("1"))?;
            }
            Ok(((), vec![]))
        })
    }

    pub fn site_note(&self, n: Note) -> Result<Option<String>> {
        note(self.read(), n)
    }

    pub fn site_remember(&mut self, n: Note, value: Option<&str>) -> Result<()> {
        self.write(|c| Ok((remember(c, n, value)?, vec![])))
    }

    pub fn site_view(&self) -> Result<SiteView> {
        let c = self.read();
        let text = |n| note(c, n).map(Option::unwrap_or_default);
        let time = |n| note(c, n).map(|v| v.and_then(|v| v.parse().ok()));
        let mut owed = Owed::default();
        for q in Queue::ALL {
            let o = q.owed(c)?;
            owed = Owed { pending: owed.pending + o.pending, rejected: owed.rejected + o.rejected };
        }
        Ok(SiteView {
            linked: self.site_key()?.is_some(),
            revoked: note(c, Note::Revoked)?.as_deref() == Some("1"),
            app: text(Note::App)?,
            business: text(Note::Business)?,
            paired_at: time(Note::PairedAt)?,
            last_ok_at: time(Note::LastOkAt)?,
            owed,
        })
    }

    /* ---------- Очереди ---------- */

    pub fn site_batch(&self, q: Queue) -> Result<Vec<Value>> {
        q.batch(self.read())
    }

    pub fn site_settle(&mut self, now: i64, q: Queue, v: &Verdict) -> Result<()> {
        self.write(|c| Ok((q.settle(c, now, v)?, vec![])))
    }

    /// Всё, что сайт не принял
    pub fn site_rejected(&self) -> Result<Vec<Rejected>> {
        let mut out = Vec::new();
        for q in [Queue::Sessions, Queue::Topups, Queue::Shifts, Queue::BarSales] {
            out.extend(q.rejected(self.read())?);
        }
        Ok(out)
    }

    /// Причину отказа устранили — отклонённое снова встаёт в очередь
    pub fn site_retry(&mut self) -> Result<()> {
        self.write(|c| {
            for q in Queue::ALL {
                let (table, what) = q.source();
                run(c, &format!("UPDATE {table} SET sync_error = NULL WHERE {what} AND synced_at IS NULL AND sync_error IS NOT NULL"), [])?;
            }
            Ok(((), vec![]))
        })
    }

    /* ---------- Что сайт знает о кассе ---------- */

    /// Балансы всех гостей «на сейчас»
    pub fn balances(&self) -> Result<Vec<(String, i64)>> {
        all(self.read(), "SELECT ext_id, balance FROM guests", [], |r| Ok((r.get(0)?, r.get(1)?)))
    }

    /// Цены кассы: владелец может взять их за основу своего прайса
    pub fn local_prices(&self) -> Result<Value> {
        let tariffs: Vec<Tariff> = self.tariffs()?.into_iter().take(30).collect();
        let packages: Vec<_> = self.packages()?.into_iter().take(50).map(|p| p.package).collect();
        Ok(json!({ "tariffs": tariffs, "packages": packages }))
    }

    /* ---------- Что пришло с сайта ---------- */

    pub fn take_site_prices(&mut self, now: i64, p: &SitePrices) -> Result<()> {
        self.apply_site_prices(now, &p.tariffs, &p.packages)?;
        self.write(|c| {
            remember(c, Note::PricesVersion, Some(&p.version.to_string()))?;
            // Цены кассы изменились — сайт узнает их со следующей отметкой
            remember(c, Note::PricesHash, None)?;
            Ok(((), vec![]))
        })
    }

    /// Логин и пароль подошли на сайте: сотрудник появляется в кассе. Его версия новая — список сотрудников перечитаем
    pub fn take_site_login(&mut self, now: i64, u: &SiteStaff, password: &str) -> Result<()> {
        self.save_site_staff(now, u, password)?;
        self.site_remember(Note::StaffHash, None)
    }

    /// Состояние заявки с сайта. `true` — деньги на балансе, пора сказать об этом сайту
    pub fn take_topup(&mut self, now: i64, t: &SiteTopup) -> Result<bool> {
        let known: Option<bool> = one(self.read(), "SELECT applied_at IS NOT NULL FROM online_topups WHERE id = ?1", [t.id], |r| r.get(0))?;
        let paid = t.status == "paid" && !t.applied;
        match known {
            Some(true) => return Ok(paid),
            Some(false) => {}
            None => {
                // Заявку создавали не с этой кассы (переустановка): зачисляем по гостю, если он есть
                let Some(guest) = one(self.read(), "SELECT id FROM guests WHERE ext_id = ?1", [&t.guest_ext_id], |r| r.get(0))? else { return Ok(false) };
                self.save_topup(By { now, operator: "" }, guest, &SiteTopup { status: "pending".to_owned(), ..t.clone() })?;
            }
        }
        self.update_online(now, t.id, &t.status)?;
        Ok(paid)
    }

    pub fn save_topup(&mut self, by: By, guest: GuestId, t: &SiteTopup) -> Result<()> {
        let expires_at = t.expires_at.as_deref().and_then(crate::time::parse_iso);
        let t = OnlineTopup { id: t.id, guest_id: guest, amount: t.amount, pay_url: t.pay_url.clone(), status: t.status.clone(), test: t.test, expires_at };
        self.save_online(by, &t)
    }

    /// Гостю выдана ссылка на оплату
    pub fn note_topup(&mut self, by: By, guest: &str, amount: i64) -> Result<()> {
        self.write(|c| Ok((log(c, by, "guest.online.link", About::default(), &json!({ "guest": guest, "amount": amount }))?, vec![])))
    }

    /* ---------- Лицензия ---------- */

    pub fn license(&self, now: i64) -> LicenseStatus {
        self.license.status(now, self.linked())
    }

    /// Ключ сайта на месте. База не читается — считаем, что подключена: из-за сбоя чтения продажу не останавливаем
    fn linked(&self) -> bool {
        note(self.read(), Note::Key).map_or(true, |k| k.is_some())
    }

    /// Можно ли сейчас продавать новые сессии и сколько компьютеров разрешено
    pub(super) fn licensed(&self, now: i64) -> Result<()> {
        self.license.can_sell(now, self.linked())
    }

    pub(super) fn room(&self, now: i64) -> Option<i64> {
        self.license.room(now, self.linked())
    }

    pub fn license_enabled(&self) -> bool {
        self.license.enabled()
    }

    pub fn take_license(&mut self, now: i64, l: &SiteLicense) -> Result<()> {
        if !l.configured {
            self.license.clear();
            return self.write(|c| Ok((put(c, "license", None)?, vec![])));
        }
        let (Some(payload), Some(signature)) = (&l.payload, &l.signature) else { return Ok(()) };
        let app = note(self.read(), Note::AppId)?.and_then(|v| v.parse().ok());
        let raw = self.license.apply(now, payload, signature, app)?;
        self.write(|c| Ok((put(c, "license", Some(&raw))?, vec![])))
    }

    pub(super) fn touch_license(&mut self, now: i64) -> Result<()> {
        let Some(raw) = self.license.touch(now) else { return Ok(()) };
        self.write(|c| Ok((put(c, "license", Some(&raw))?, vec![])))
    }

    /* ---------- Выпуски программы ПК ---------- */

    pub fn rollout(&self) -> Result<Option<Rollout>> {
        Ok(flag(self.read(), "updateRollout")?.and_then(|v| serde_json::from_str(&v).ok()))
    }

    /// Начать раздачу проверенного выпуска или остановить её. Старая версия раздаётся так же — это откат
    pub fn set_rollout(&mut self, by: By, offer: Option<UpdateOffer>) -> Result<()> {
        self.write(|c| {
            let r = offer.as_ref().map(|o| Rollout { version: o.version.clone(), auto: o.auto });
            put(c, "updateRollout", r.as_ref().map(|r| json!(r).to_string()).as_deref())?;
            let data = json!({ "version": r.as_ref().map(|r| &r.version), "auto": r.as_ref().is_some_and(|r| r.auto) });
            Ok((log(c, by, "update.rollout", About::default(), &data)?, vec![]))
        })?;
        self.offer_update(offer)
    }
}
