//! Зал: компьютеры, цены, смены и сессии — то же, что `apps/hall/src/hall.ts`.
//!
//! Три правила, которые в TypeScript держатся на внимательности, здесь держит компилятор (учебник, главы 45 и 46):
//! - проверки и запись — в одной транзакции [`Hall::write`]; «посмотрел, подождал, записал» не получится: ждать внутри нельзя;
//! - старт — два шага: [`Hall::begin_start`] отдаёт [`Starting`], его можно подтвердить или отменить, и только один раз;
//! - компьютеры узнают о переменах после записи: список копится в [`Hall::take_changed`], отменённая запись в него не попадает.
//!
//! Сеть зал не видит: кто на связи, говорят снаружи, а какие экраны изменились — [`Hall::take_changed`] и [`Hall::screens`].

mod bar;
mod bookings;
mod brand;
mod games;
mod guests;
mod hardware;
mod ids;
mod import;
mod links;
mod money;
mod pairing;
mod passwords;
mod pcs;
mod prices;
mod report;
mod rules;
mod screen;
mod sessions;
mod settings;
mod shifts;
mod site;
mod staff;
mod view;
mod wallet;

use std::collections::{BTreeSet, HashMap};

use rusqlite::{CachedStatement, Connection, OptionalExtension, Params, Row};
use serde_json::Value;

use crate::check::trim;
use crate::db::{Db, Tx};
use crate::errors::Result;
use crate::license::License;
use crate::protocol::UpdateOffer;
use crate::secrets::Sealer;

pub use bar::{Item, NewSale, Product, SaleItem, SaleView};
pub use bookings::{BookingRules, BookingView, NewBooking};
pub use brand::{SiteBrand, SiteLogo};
pub use games::{ListedGame, NewGame};
pub use guests::{Discount, GuestCard, GuestEdit, GuestView, Listed, Named, NewGuest, Referral, SiteCredit, SiteGuest};
pub use hardware::PcHardware;
pub use ids::{BookingId, GameId, GuestId, OpId, PackageId, PcId, ProductId, SaleId, SessionId, ShiftId, StaffId, TopupId};
pub use import::{Import, ImportAction, ImportLine};
pub use links::{LinkBreak, LinkHistory, Worst};
pub use money::{Part, Payment};
pub use pairing::{Enrollment, PairCode, Paired};
pub use passwords::{Answer, Question};
pub use pcs::AddedPc;
pub use prices::{Block, Buy, NewPackage, SitePackage};
pub use report::{ByMethod, BySource, Event, ShiftReport, Taken};
pub use rules::{DiscountRules, GuestRules, ReferralRules, Tier};
pub use screen::SpentNow;
pub use sessions::{LoggedIn, Offline, OfflineSession, SessionView, Start, Starting, StopPreview, Ticked};
pub use settings::{AppsControl, Switch};
pub use shifts::{CashOut, Flow, ShiftView};
pub use site::{Note, Owed, Queue, Rejected, Rollout, SiteKey, SiteLicense, SiteLink, SitePrices, SiteTopup, SiteView, Verdict};
pub use staff::{Entered, LoginKind, NewStaff, Rights, Role, SiteStaff, StaffEdit, StaffView};
pub use view::{GameStat, GameStats, MapPc, Package, PcStatus, Presence, Right};
pub use wallet::{OnlineTopup, OnlineTopupView, OpView};

/// Кто и когда: часы и сотрудник приходят снаружи, поэтому один и тот же вечер можно повторить секунда в секунду
#[derive(Debug, Clone, Copy)]
pub struct By<'a> {
    pub now: i64,
    pub operator: &'a str,
}

pub struct Hall {
    db: Db,
    /// Смещение часов клуба от UTC в минутах (Ташкент: +300)
    tz: i64,
    changed: BTreeSet<PcId>,
    /// Какая бронь сейчас на экране компьютера
    shown: HashMap<PcId, BookingId>,
    /// Когда касса последний раз отметилась, что работает
    stamped_at: i64,
    /// Компьютер → сессия, у которой из кассы выключили звук. Только в памяти: после перезапуска звук обычный
    muted: HashMap<PcId, String>,
    /// Выпуск программы ПК, который раздаём
    release: Option<UpdateOffer>,
    license: License,
    /// Чем закрыт ключ сайта в базе
    sealer: Option<Sealer>,
}

impl Hall {
    pub fn new(db: Db, tz: i64) -> Result<Self> {
        // Сервер выключили посреди старта: компьютер не подтвердил — сессии не было
        db.conn().execute("UPDATE sessions SET status = 'cancelled', ended_at = started_at WHERE status = 'starting'", [])?;
        Ok(Self {
            db,
            tz,
            changed: BTreeSet::new(),
            shown: HashMap::new(),
            stamped_at: 0,
            muted: HashMap::new(),
            release: None,
            license: License::default(),
            sealer: None,
        })
    }

    pub fn tz(&self) -> i64 {
        self.tz
    }

    /// Все компьютеры зала
    pub fn pc_ids(&self) -> Result<Vec<PcId>> {
        pcs::every(self.read())
    }

    /// Сертификат кассы, как он лежит в базе: ключ и сертификат в PEM
    pub fn identity(&self) -> Result<Option<String>> {
        settings::flag(self.read(), "tls")
    }

    pub fn set_identity(&mut self, value: &str) -> Result<()> {
        self.write(|c| Ok((settings::put(c, "tls", Some(value))?, vec![])))
    }

    pub fn club_name(&self) -> Result<String> {
        screen::club_name(self.read())
    }

    /// Экраны посчитать не удалось — вернуть их в список
    pub fn put_back_changed(&mut self, pcs: BTreeSet<PcId>) {
        self.changed.extend(pcs);
    }

    /// Компьютеры, у которых что-то изменилось с прошлого вызова: им пора послать новое состояние
    pub fn take_changed(&mut self) -> BTreeSet<PcId> {
        std::mem::take(&mut self.changed)
    }

    fn read(&self) -> &Connection {
        self.db.conn()
    }

    /// Проверить и записать — всё или ничего. Вторым возвращаются компьютеры, которых это касается
    fn write<T>(&mut self, f: impl FnOnce(&Tx) -> Result<(T, Vec<PcId>)>) -> Result<T> {
        let (out, pcs) = self.db.tx(f)?;
        self.changed.extend(pcs);
        Ok(out)
    }
}

fn prepare<'c>(c: &'c Connection, sql: &str) -> Result<CachedStatement<'c>> {
    #[cfg(debug_assertions)]
    crate::plans::check(c, sql);
    let q = c.prepare_cached(sql)?;
    // `UPDATE … RETURNING` — тоже чтение строк; но и он — только внутри записи
    debug_assert!(q.readonly() || !c.is_autocommit(), "запись мимо транзакции: {sql}");
    Ok(q)
}

/// Одна строка или ничего
fn one<T>(c: &Connection, sql: &str, p: impl Params, f: impl FnOnce(&Row) -> rusqlite::Result<T>) -> Result<Option<T>> {
    Ok(prepare(c, sql)?.query_row(p, f).optional()?)
}

fn all<T>(c: &Connection, sql: &str, p: impl Params, f: impl FnMut(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
    Ok(prepare(c, sql)?.query_map(p, f)?.collect::<rusqlite::Result<_>>()?)
}

fn run(c: &Tx, sql: &str, p: impl Params) -> Result<usize> {
    Ok(prepare(c, sql)?.execute(p)?)
}

/// Номер только что добавленной строки
fn new_id<T: From<i64>>(c: &Tx) -> T {
    T::from(c.last_insert_rowid())
}

/// О чём запись в журнале
#[derive(Default, Clone, Copy)]
struct About {
    pc: Option<PcId>,
    session: Option<SessionId>,
}

fn log(c: &Tx, by: By, kind: &str, about: About, data: &Value) -> Result<()> {
    run(
        c,
        "INSERT INTO events (at, kind, pc_id, session_id, operator, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        (by.now, kind, about.pc, about.session, by.operator, data.to_string()),
    )?;
    Ok(())
}

/// Первые `n` знаков — счёт как у `slice()` в JavaScript (UTF-16)
fn cut(s: &str, n: usize) -> String {
    if s.len() <= n { s.to_owned() } else { String::from_utf16_lossy(&s.encode_utf16().take(n).collect::<Vec<_>>()) }
}

/// Номер для сайта — случайный UUID версии 4
pub(crate) fn new_ext_id() -> String {
    use aes_gcm::aead::{OsRng, rand_core::RngCore};
    let mut b = [0u8; 16];
    OsRng.fill_bytes(&mut b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
    [&hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]].join("-")
}
