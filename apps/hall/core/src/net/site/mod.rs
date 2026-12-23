//! Обмен с сайтом Tillo. Зал работает и без интернета: сайт получает копию — компьютеры, сессии, деньги, смены, — а касса забирает
//! прайс, товары, сотрудников и лицензию. Очередь ждёт в базе; номер записи — ключ, поэтому повтор ничего не удваивает.
//!
//! - Обменом владеет **одна задача** ([`Cloud::run`]): два обмена разом невозможны, а новое подключение обрывает идущий.
//! - Обмен — из **частей**; беда одной не останавливает остальные ([`Round::part`], учебник, глава 54).
//! - Всё, что пришло с сайта, записывается только **пока касса подключена тем же ключом** ([`Cloud::take`]).

mod live;
mod round;
mod wire;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use reqwest::Method;
use serde::de::{DeserializeOwned, IgnoredAny};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{Instant, MissedTickBehavior, interval};

pub use live::OnlinePay;
use live::{Live, News};
use wire::Wire;

use super::kassa::{Kassa, PayLink};
use crate::errors::{Code, Error, Result};
use crate::hall::{By, GuestId, Hall, LoginKind, OnlineTopupView, Owed, SiteGuest, SiteKey, SiteLink, SiteStaff, SiteTopup, SiteView, TopupId};

pub const SITE: &str = "https://tillo.onrender.com";
/// Кассир у экрана ждёт вход: молчит сайт — пускаем по сохранённому входу, а не через полминуты
const LOGIN_WITHIN: Duration = Duration::from_secs(8);
/// Об оплате сайт скажет сам; спрашиваем изредка — вдруг сообщение потерялось
const TOPUP_ASK_EVERY: Duration = Duration::from_secs(15);

#[derive(Debug, Clone)]
pub struct SiteOptions {
    pub url: String,
    pub version: String,
    pub machine: String,
    /// Сколько ждать ответа
    pub within: Duration,
    /// Как часто обмениваться; `None` — только по просьбе (проверки)
    pub every: Option<Duration>,
    pub heartbeat: Duration,
    pub credit: Duration,
    pub license: Duration,
    /// Держать постоянное подключение
    pub live: bool,
}

impl Default for SiteOptions {
    fn default() -> Self {
        let s = Duration::from_secs;
        Self {
            url: SITE.to_owned(),
            version: String::new(),
            machine: String::new(),
            within: s(30),
            every: Some(s(15)),
            heartbeat: s(55),
            credit: s(600),
            license: s(1800),
            live: true,
        }
    }
}

/// Почему сайт не сделал того, о чём просили
#[derive(Debug)]
pub(super) enum Trouble {
    Offline,
    /// Владелец отключил кассу на сайте
    Revoked,
    NotLinked,
    /// Сайт ответил отказом
    Refused {
        status: u16,
        code: String,
        message: String,
    },
    /// Не получилось у самой кассы
    Own(Error),
}

const REVOKED: &str = "Кассу отключили на сайте — подключите её заново новым кодом";
const OFFLINE: &str = "Нет связи с сайтом";

impl From<Error> for Trouble {
    fn from(e: Error) -> Self {
        Self::Own(e)
    }
}

impl Trouble {
    /// Продолжать обмен незачем: связи нет или говорить больше не от чьего имени
    fn stops(&self) -> bool {
        matches!(self, Self::Offline | Self::Revoked | Self::NotLinked | Self::Own(Error::Hall { code: Code::Stopped, .. }))
    }

    fn message(&self) -> String {
        match self {
            Self::Offline => OFFLINE.to_owned(),
            Self::Revoked => REVOKED.to_owned(),
            Self::NotLinked => "Касса не подключена к сайту".to_owned(),
            Self::Refused { message, .. } => message.clone(),
            Self::Own(Error::Hall { message, .. }) => message.clone(),
            Self::Own(e) => {
                tracing::error!("[site] {e}");
                "Ошибка обмена с сайтом".to_owned()
            }
        }
    }

    /// Отказ на онлайн-пополнение — словами для кассира и гостя
    fn topup(self) -> Error {
        match self {
            Self::Offline => Error::hall(Code::CloudDown, "Нет связи с сайтом — онлайн-оплата сейчас недоступна"),
            Self::NotLinked => Error::hall(Code::NoCloud, "Касса не подключена к сайту — онлайн-оплата недоступна"),
            Self::Revoked => Error::hall(Code::AppRevoked, REVOKED),
            Self::Refused { code, .. } if code == "ONLINE_OFF" => {
                Error::hall(Code::OnlineOff, "Онлайн-оплата клуба не подключена — владелец включает её на сайте: Настройки → «Оплата и чеки»")
            }
            Self::Refused { code, message, .. } => Error::hall(code.parse().unwrap_or(Code::Cloud), message),
            Self::Own(e) => e,
        }
    }
}

/// Что известно об обмене прямо сейчас; после перезапуска узнаётся заново
#[derive(Debug, Clone, Default)]
struct Seen {
    last_error: Option<String>,
    license_error: Option<String>,
    /// Насколько часы кассы спешат
    skew: Option<i64>,
    online: Option<OnlinePay>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStatus {
    #[serde(flatten)]
    pub site: SiteView,
    pub url: String,
    pub last_error: Option<String>,
    pub clock_skew_ms: Option<i64>,
    pub online: Option<OnlinePay>,
    /// Есть постоянное подключение
    pub live: bool,
}

/// Коротко — для значка в шапке экрана
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudBrief {
    pub linked: bool,
    pub revoked: bool,
    #[serde(flatten)]
    pub owed: Owed,
    pub last_ok_at: Option<i64>,
    pub last_error: Option<String>,
    pub clock_skew_ms: Option<i64>,
    pub online: Option<OnlinePay>,
}

impl From<CloudStatus> for CloudBrief {
    fn from(s: CloudStatus) -> Self {
        Self {
            linked: s.site.linked,
            revoked: s.site.revoked,
            owed: s.site.owed,
            last_ok_at: s.site.last_ok_at,
            last_error: s.last_error,
            clock_skew_ms: s.clock_skew_ms,
            online: s.online,
        }
    }
}

enum Event {
    /// Обменяться и сказать, когда закончили
    Sync(oneshot::Sender<()>),
    News(News),
    /// Сайт закрыл подключение: ключ или модуль
    Refused,
    /// Кассу подключили; прежний обмен — оборвать
    Linked(Box<SiteLink>, oneshot::Sender<Result<()>>),
    Unlink(oneshot::Sender<Result<()>>),
}

struct Inner {
    kassa: Kassa,
    wire: Wire,
    live: Live,
    options: SiteOptions,
    seen: Mutex<Seen>,
    events: mpsc::Sender<Event>,
    /// Спросить сайт, даже если сказать нечего
    force: AtomicBool,
    /// Каким ключом держать постоянное подключение
    key: watch::Sender<Option<String>>,
    asked: Mutex<HashMap<TopupId, Instant>>,
}

#[derive(Clone)]
pub struct Cloud(Arc<Inner>);

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Cloud {
    /// Начать обмен. Остановится вместе с кассой
    pub fn start(kassa: Kassa, options: SiteOptions) -> Result<Self> {
        let wire = Wire::new(&options.url)?;
        let (events, inbox) = mpsc::channel(64);
        let (key, keys) = watch::channel(None);
        let live = Live::default();
        if options.live {
            tokio::spawn(live.clone().keep(wire.clone(), keys, events.clone()));
        }
        let cloud =
            Self(Arc::new(Inner { kassa, wire, live, options, seen: Mutex::default(), events, force: AtomicBool::new(false), key, asked: Mutex::default() }));
        tokio::spawn(cloud.clone().run(inbox));
        Ok(cloud)
    }

    fn seen(&self) -> MutexGuard<'_, Seen> {
        locked(&self.0.seen)
    }

    /* ---------- Обмен по расписанию ---------- */

    async fn run(self, mut inbox: mpsc::Receiver<Event>) {
        let mut memory = round::Memory::default();
        let mut news: Option<News> = None;
        let mut waiting: Vec<oneshot::Sender<()>> = Vec::new();
        let mut every = interval(self.0.options.every.unwrap_or(Duration::from_secs(86_400)));
        every.set_missed_tick_behavior(MissedTickBehavior::Delay);
        if self.0.options.every.is_none() {
            every.tick().await;
        }
        loop {
            tokio::select! {
                e = inbox.recv() => match e {
                    None => return,
                    Some(e) => if !self.hear(e, &mut memory, &mut news, &mut waiting).await { continue },
                },
                _ = every.tick() => {}
            }
            // Пока идёт обмен, просьбы присоединяются к нему; новое подключение обрывает его и начинает заново
            loop {
                let fresh = news.take();
                // Отказ на постоянном подключении пришёл посреди обмена: этот обмен о нём мог и не узнать
                let mut refused = false;
                let relinked = {
                    let round = self.round(&mut memory, fresh);
                    tokio::pin!(round);
                    loop {
                        tokio::select! {
                            () = &mut round => break None,
                            e = inbox.recv() => match e {
                                None => return,
                                Some(Event::Sync(done)) => waiting.push(done),
                                Some(Event::News(n)) => merge(&mut news, n),
                                Some(Event::Refused) => {
                                    self.0.force.store(true, Ordering::Relaxed);
                                    refused = true;
                                }
                                Some(e @ (Event::Linked(..) | Event::Unlink(_))) => break Some(e),
                            },
                        }
                    }
                };
                let again = match relinked {
                    Some(e) => self.hear(e, &mut memory, &mut news, &mut waiting).await,
                    // Сайт сообщил новое, пока шёл обмен, — забираем сразу
                    None => news.is_some() || refused,
                };
                if !again {
                    break;
                }
            }
            for done in waiting.drain(..) {
                let _ = done.send(());
            }
        }
    }

    /// Услышать просьбу; `true` — нужен обмен
    async fn hear(&self, e: Event, memory: &mut round::Memory, news: &mut Option<News>, waiting: &mut Vec<oneshot::Sender<()>>) -> bool {
        match e {
            Event::Sync(done) => waiting.push(done),
            Event::News(n) => merge(news, n),
            Event::Refused => self.0.force.store(true, Ordering::Relaxed),
            Event::Linked(p, reply) => {
                let out = self.0.kassa.hall.ask(move |h, now| h.link_site(now, &p)).await;
                (*memory, *news) = (round::Memory::default(), None);
                *self.seen() = Seen::default();
                let ok = out.is_ok();
                drop(reply.send(out));
                return ok;
            }
            Event::Unlink(reply) => {
                let out = self.0.kassa.hall.ask(|h, _| h.unlink_site()).await;
                (*memory, *news) = (round::Memory::default(), None);
                *self.seen() = Seen::default();
                self.0.key.send_replace(None);
                drop(reply.send(out));
                return false;
            }
        }
        true
    }

    async fn tell<T>(&self, make: impl FnOnce(oneshot::Sender<T>) -> Event) -> Result<T> {
        let (tx, rx) = oneshot::channel();
        let closing = || Error::hall(Code::Stopped, "Касса закрывается");
        self.0.events.send(make(tx)).await.map_err(|_| closing())?;
        rx.await.map_err(|_| closing())
    }

    /// Обменяться сейчас. `force` — спросить сайт, даже если сказать нечего: сразу видно, есть ли связь
    pub async fn sync(&self, force: bool) -> Result<CloudStatus> {
        if force {
            self.0.force.store(true, Ordering::Relaxed);
        }
        self.tell(Event::Sync).await?;
        self.status().await
    }

    pub async fn status(&self) -> Result<CloudStatus> {
        let site = self.0.kassa.hall.ask(|h, _| h.site_view()).await?;
        Ok(self.with(site))
    }

    /// Состояние связи: из базы и из памяти
    pub fn with(&self, site: SiteView) -> CloudStatus {
        let seen = self.seen().clone();
        let live = self.0.key.borrow().as_ref().is_some_and(|k| self.0.live.ready(k));
        CloudStatus {
            url: self.0.wire.origin.clone(),
            // «Отключена» и причина — вместе: в память причина попадает на мгновение позже, чем отметка в базу
            last_error: seen.last_error.or_else(|| site.revoked.then(|| REVOKED.to_owned())),
            clock_skew_ms: seen.skew,
            online: seen.online.filter(|_| site.linked),
            live: site.linked && live,
            site,
        }
    }

    /// Почему последняя лицензия не принята
    pub fn license_error(&self) -> Option<String> {
        self.seen().license_error.clone()
    }

    /* ---------- Вызовы ---------- */

    async fn link(&self) -> std::result::Result<SiteKey, Trouble> {
        self.0.kassa.hall.ask(|h, _| h.site_key()).await?.ok_or(Trouble::NotLinked)
    }

    /// Вызов от имени кассы: через постоянное подключение, а нет его — обычным запросом
    async fn call<T: DeserializeOwned>(
        &self,
        link: &SiteKey,
        method: Method,
        path: &str,
        body: Option<Value>,
        within: Duration,
    ) -> std::result::Result<T, Trouble> {
        let name = if method == Method::GET {
            "GET"
        } else if method == Method::PUT {
            "PUT"
        } else {
            "POST"
        };
        let within = within.min(self.0.options.within);
        let heard = match self.0.live.ask(&link.key, name, path, body.as_ref(), within).await {
            Some(heard) => heard,
            None => self.0.wire.ask(method, path, body.as_ref(), Some(&link.key), within).await,
        };
        let heard = heard.ok_or(Trouble::Offline)?;
        let text = |k: &str| heard.data[k].as_str().map(str::to_owned);
        if (200..300).contains(&heard.status) {
            return T::deserialize(&heard.data).map_err(|_| Trouble::Refused {
                status: heard.status,
                code: String::new(),
                message: "Сайт ответил непонятно".to_owned(),
            });
        }
        let code = text("code").unwrap_or_default();
        if heard.status == 401 && code == "APP_REVOKED" {
            let link = link.clone();
            self.0.kassa.hall.ask(move |h, _| h.site_revoked(&link)).await?;
            return Err(Trouble::Revoked);
        }
        Err(Trouble::Refused {
            status: heard.status, code, message: text("error").unwrap_or_else(|| format!("Сайт ответил ошибкой {}", heard.status))
        })
    }

    async fn get<T: DeserializeOwned>(&self, link: &SiteKey, path: &str) -> std::result::Result<T, Trouble> {
        self.call(link, Method::GET, path, None, Duration::MAX).await
    }

    async fn post<T: DeserializeOwned>(&self, link: &SiteKey, path: &str, body: Value) -> std::result::Result<T, Trouble> {
        self.call(link, Method::POST, path, Some(body), Duration::MAX).await
    }

    /// Записать то, что ответил сайт, — если касса всё ещё подключена тем же ключом
    async fn take<T: Send + 'static>(&self, link: &SiteKey, f: impl FnOnce(&mut Hall, i64) -> Result<T> + Send + 'static) -> std::result::Result<T, Trouble> {
        let link = link.clone();
        let done = self.0.kassa.hall.ask(move |h, now| if h.still_linked(&link)? { f(h, now).map(Some) } else { Ok(None) }).await?;
        done.ok_or(Trouble::NotLinked)
    }

    /* ---------- Подключение ---------- */

    /// Код с сайта (Настройки → «ПК-зал») меняется на постоянный ключ
    pub async fn pair(&self, code: &str) -> Result<CloudStatus> {
        let o = &self.0.options;
        let body = json!({ "code": code, "version": o.version, "machine": o.machine });
        let heard = self.0.wire.ask(Method::POST, "/pair", Some(&body), None, o.within).await;
        let heard = heard.ok_or_else(|| Error::hall(Code::CloudDown, "Нет связи с сайтом — проверьте интернет и попробуйте ещё раз"))?;
        let Some(link) = Some(&heard).filter(|h| h.status == 200).and_then(|h| SiteLink::deserialize(&h.data).ok()) else {
            let why = heard.data["code"].as_str().unwrap_or("");
            if why == "RATE_LIMIT" {
                return Err(Error::hall(Code::RateLimit, "Слишком много попыток — подождите 15 минут"));
            }
            // Своими словами: сайт называет себя «CRM», а кассиру это слово ничего не говорит
            let plain = "Код не подошёл или устарел — возьмите на сайте новый";
            let text = if why == "BAD_CODE" || heard.status == 400 { plain } else { heard.data["error"].as_str().unwrap_or(plain) };
            return Err(Error::hall(Code::BadCode, text));
        };
        self.tell(|tx| Event::Linked(Box::new(link), tx)).await??;
        self.sync(false).await
    }

    /// Забыть сайт. Там касса останется в списке — отключить её может владелец
    pub async fn unlink(&self) -> Result<()> {
        self.tell(Event::Unlink).await?
    }

    /* ---------- Сотрудники ---------- */

    /// Вход логином Tillo. Своего сотрудника кассы сайт не касается; сайт молчит — впустит сохранённый вход
    pub async fn staff_login(&self, login: &str, password: &str) -> Result<()> {
        let name = login.to_owned();
        let (key, (kind, offline)) = self.0.kassa.hall.ask(move |h, _| Ok((h.site_key()?, h.login_kind(&name)?))).await?;
        let Some(link) = key.filter(|_| kind != LoginKind::Local) else { return Ok(()) };
        let body = json!({ "login": login, "password": password });
        let wrong = || Error::hall(Code::BadCredentials, "Неверный логин или пароль");
        match self.call::<SiteStaff>(&link, Method::POST, "/staff/login", Some(body), LOGIN_WITHIN).await {
            Ok(u) => {
                let password = password.to_owned();
                match self.take(&link, move |h, now| h.take_site_login(now, &u, &password)).await {
                    Ok(()) => Ok(()),
                    Err(Trouble::Own(e)) => Err(e),
                    Err(e) => Err(Error::hall(Code::CloudError, e.message())),
                }
            }
            Err(Trouble::Offline | Trouble::Revoked) if kind == LoginKind::Cloud && !offline => Err(Error::hall(
                Code::NeedOnline,
                "Нет связи с сайтом: этот логин Tillo ещё не входил в кассу или сменил пароль — войдите, когда появится интернет",
            )),
            Err(Trouble::Offline | Trouble::Revoked) => Ok(()),
            // Сохранённый вход не проверяем — сайт уже сказал «нет»
            Err(Trouble::Refused { code, message, .. }) => Err(match code.parse() {
                Ok(Code::BadCredentials) => wrong(),
                Ok(code @ (Code::NotHallStaff | Code::Locked | Code::RateLimit)) => Error::hall(code, message),
                _ => Error::hall(Code::CloudError, message),
            }),
            Err(e) => Err(Error::hall(Code::CloudError, e.message())),
        }
    }

    /* ---------- Онлайн-пополнение ---------- */

    /// Ссылка на оплату: гость платит по QR в приложении банка, деньги приходят на счёт клуба
    pub async fn create_topup(&self, guest: GuestId, amount: i64, operator: String) -> Result<OnlineTopupView> {
        let g = self.0.kassa.hall.ask(move |h, now| h.guest(guest, now)).await?;
        if !g.active {
            return Err(Error::hall(Code::GuestOff, format!("Аккаунт гостя «{}» закрыт", g.name)));
        }
        let made = async {
            let link = self.link().await?;
            let t: SiteTopup = self.post(&link, "/online-topups", json!({ "guestExtId": g.ext_id, "guestName": g.name, "amount": amount })).await?;
            self.take(&link, move |h, now| {
                let by = By { now, operator: &operator };
                h.save_topup(by, guest, &t)?;
                h.note_topup(by, &g.name, amount)?;
                h.online(t.id, now)
            })
            .await
        };
        made.await.map_err(Trouble::topup)
    }

    pub async fn pay_link(&self, guest: GuestId, amount: i64) -> Result<PayLink> {
        let t = self.create_topup(guest, amount, "гость с компьютера".to_owned()).await?;
        Ok(PayLink { pay_url: t.pay_url, amount: t.amount, expires_at: t.expires_at })
    }

    /// Касса показывает QR и ждёт: оплачено — сразу на баланс
    pub async fn check_topup(&self, id: TopupId) -> Result<OnlineTopupView> {
        let view = move |h: &mut Hall, now| h.online(id, now);
        let local = self.0.kassa.hall.ask(view).await?;
        if local.applied || local.status != "pending" {
            return Ok(local);
        }
        let asked = async {
            let link = self.link().await?;
            {
                let mut asked = locked(&self.0.asked);
                asked.retain(|_, at| at.elapsed() < TOPUP_ASK_EVERY);
                if self.0.live.ready(&link.key) && asked.contains_key(&id) {
                    return Ok(());
                }
                asked.insert(id, Instant::now());
            }
            let t = self.get(&link, &format!("/online-topups/{id}")).await?;
            self.settle(&link, t).await
        };
        match asked.await {
            // Нет связи — показываем, что знаем; оплату зачислит следующий обмен
            Ok(()) | Err(Trouble::Offline) => self.0.kassa.hall.ask(view).await,
            Err(e) => Err(e.topup()),
        }
    }

    /// Состояние заявки → касса; зачислено — говорим сайту, чтобы не присылал снова
    async fn settle(&self, link: &SiteKey, t: SiteTopup) -> std::result::Result<(), Trouble> {
        let id = t.id;
        if self.take(link, move |h, now| h.take_topup(now, &t)).await? {
            self.post::<IgnoredAny>(link, &format!("/online-topups/{id}/applied"), json!({})).await?;
        }
        Ok(())
    }

    /* ---------- После переустановки ---------- */

    /// Гости и балансы, как их помнит сайт. Добавляются только те, кого в кассе нет; возвращает, сколько
    pub async fn restore_guests(&self) -> Result<usize> {
        #[derive(Deserialize)]
        struct Guests {
            #[serde(default)]
            guests: Vec<SiteGuest>,
        }
        let done = async {
            let link = self.link().await?;
            let g: Guests = self.get(&link, "/guests").await?;
            self.take(&link, move |h, now| h.import_guests(now, &g.guests)).await
        };
        done.await.map_err(|e| match e {
            Trouble::Offline => Error::hall(Code::CloudDown, OFFLINE),
            Trouble::NotLinked => Error::hall(Code::Cloud, "Сначала подключите кассу к сайту"),
            Trouble::Own(e) => e,
            e => Error::hall(Code::Cloud, e.message()),
        })
    }
}

/// Несколько новостей подряд — действует последняя; просьба перечитать лимиты не теряется
fn merge(news: &mut Option<News>, next: News) {
    let credit = next.credit || news.as_ref().is_some_and(|n| n.credit);
    *news = Some(News { credit, ..next });
}
