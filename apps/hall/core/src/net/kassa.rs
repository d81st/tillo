//! Касса целиком: зал, связь и то, что требует обоих — посадить гостя, включить компьютер, снять экран.

use std::future::Future;
use std::ops::Deref;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::thread::available_parallelism;
use std::time::Duration;

use serde::Serialize;
use tokio::sync::Semaphore;
use tokio::task::spawn_blocking;
use tokio::time::{MissedTickBehavior, interval};

use super::link::{Blocked, GamesReport, Link, Reported};
use super::owner::{Clock, Owner};
use super::wake;
use crate::errors::{Code, Error, Result};
use crate::hall::{Answer, Buy, By, Hall, LoggedIn, OfflineSession, Payment, Presence, Question, SessionView, Start, Starting};
use crate::hall::{BookingId, GuestId, PcId, SessionId};
use crate::protocol::{FromPc, PowerAction, ShotMime, ToPc};

/// Сколько чего ждать; в проверках — меньше
#[derive(Debug, Clone, Copy)]
pub struct Options {
    /// Подтверждение от компьютера
    pub ack: Duration,
    /// Как часто проверять, что компьютер на связи
    pub ping: Duration,
    /// Код или ключ после подключения
    pub hello: Duration,
    pub shot: Duration,
    /// Пока разбуженный компьютер подключится
    pub wake: Duration,
}

impl Default for Options {
    fn default() -> Self {
        let s = Duration::from_secs;
        Self { ack: s(3), ping: s(5), hello: s(10), shot: s(10), wake: s(90) }
    }
}

type Soon<T> = Pin<Box<dyn Future<Output = T> + Send>>;
/// Ссылка на онлайн-оплату: гость и сумма. Даёт её тот, у кого есть связь с сайтом
pub type Topup = Arc<dyn Fn(GuestId, i64) -> Soon<Result<PayLink>> + Send + Sync>;
/// Разбудить компьютер по сетевому адресу; возвращает, во сколько сетей ушла команда
pub type Waker = Arc<dyn Fn(String) -> Soon<usize> + Send + Sync>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayLink {
    pub pay_url: String,
    pub amount: i64,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Shot {
    pub mime: ShotMime,
    pub data: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub at: i64,
}

/// Кого и на каких условиях посадить
#[derive(Debug, Clone)]
pub struct NewSession {
    pub pc_id: PcId,
    pub guest_name: String,
    pub guest_id: Option<GuestId>,
    pub booking_id: Option<BookingId>,
    pub ignore_booking: bool,
    pub buy: Option<Buy>,
    pub payment: Payment,
}

impl NewSession {
    fn start(&self) -> Start<'_> {
        Start {
            pc_id: self.pc_id,
            guest_name: &self.guest_name,
            guest_id: self.guest_id,
            booking_id: self.booking_id,
            ignore_booking: self.ignore_booking,
            buy: self.buy,
            payment: self.payment,
        }
    }
}

pub struct Parts {
    pub hall: Owner,
    pub(super) link: Link,
    pub(super) clock: Clock,
    pub(super) options: Options,
    /// Сколько незнакомых соединений касса слушает одновременно
    pub(super) greeting: Semaphore,
    /// Сколько ПИН и паролей проверяется сразу: каждая проверка занимает ядро и 16 МБ памяти
    checking: Semaphore,
    waker: Waker,
    topup: OnceLock<Topup>,
}

#[derive(Clone)]
pub struct Kassa(Arc<Parts>);

impl Deref for Kassa {
    type Target = Parts;
    fn deref(&self) -> &Parts {
        &self.0
    }
}

impl Kassa {
    pub fn new(hall: Hall, clock: Clock, options: Options, waker: Option<Waker>) -> std::io::Result<Self> {
        let link = Link::new();
        let screens = link.clone();
        let hall = Owner::start(hall, clock.clone(), move |list| screens.show(list))?;
        let waker = waker.unwrap_or_else(|| Arc::new(|mac| Box::pin(async move { wake::send(&mac).await })));
        // Половина ядер — людям: остальные нужны самой кассе и её экрану
        let cores = available_parallelism().map_or(1, |n| (n.get() / 2).clamp(1, 4));
        Ok(Self(Arc::new(Parts { hall, link, clock, options, greeting: Semaphore::new(64), checking: Semaphore::new(cores), waker, topup: OnceLock::new() })))
    }

    /// Кто даёт ссылки на онлайн-оплату: связь с сайтом появляется после кассы
    pub fn topups_by(&self, f: Topup) {
        drop(self.topup.set(f));
    }

    /// Время кассы
    pub fn now(&self) -> i64 {
        (self.clock)()
    }

    /// Ход времени: раз в секунду — сроки сессий и брони, с каждым пингом — наигранное без лимита
    pub async fn keep_time(self) {
        let mut second = interval(Duration::from_secs(1));
        second.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut beat = interval(self.options.ping);
        beat.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            let done = tokio::select! {
                _ = second.tick() => self.tick().await,
                _ = beat.tick() => self.show_spent().await,
            };
            match done {
                Err(Error::Hall { code: Code::Stopped, .. }) => return,
                Err(e) => tracing::error!("[kassa] {e}"),
                Ok(()) => {}
            }
        }
    }

    pub async fn tick(&self) -> Result<()> {
        let t = self.hall.ask(|h, now| h.tick(now)).await?;
        for (id, e) in &t.failed {
            tracing::error!("[kassa] сессия {id} не закрылась по времени: {e}");
        }
        for e in &t.trouble {
            tracing::error!("[kassa] {e}");
        }
        Ok(())
    }

    pub async fn show_spent(&self) -> Result<()> {
        let list = self.hall.ask(|h, now| h.spent_now(now)).await?;
        self.link.show_spent(list);
        Ok(())
    }

    /// Посадить гостя. Отдельной задачей: кассир закрыл вкладку, а начатое всё равно доводится до конца — сессия либо
    /// идёт, либо её нет
    pub async fn start(&self, operator: String, s: NewSession) -> Result<SessionView> {
        let kassa = self.clone();
        whole(async move {
            let start = match kassa.begin(&operator, s.clone()).await {
                Err(Error::Hall { code: Code::PcOffline, message }) => {
                    kassa.wake_for(&operator, s.pc_id, message).await?;
                    // Пока компьютер включался, его могли занять или забронировать: всё проверяется заново
                    kassa.begin(&operator, s).await?
                }
                other => other?,
            };
            kassa.finish(operator, start).await
        })
        .await
    }

    async fn begin(&self, operator: &str, s: NewSession) -> Result<Starting> {
        let (link, operator) = (self.link.clone(), operator.to_owned());
        self.hall.ask(move |h, now| h.begin_start(By { now, operator: &operator }, &s.start(), link.online(s.pc_id))).await
    }

    /// Компьютер выключен, а адрес известен — включаем и ждём. `refusal` — что ответить, если адреса нет
    async fn wake_for(&self, operator: &str, pc: PcId, refusal: String) -> Result<()> {
        let offline = |why: &str| Error::hall(Code::PcOffline, format!("{refusal}{why}"));
        if self.hall.ask(move |h, _| Ok(h.mac_of(pc).is_err())).await? {
            return Err(offline(""));
        }
        if self.wake(operator, pc).await.is_err() || !self.link.wait_online(pc, self.options.wake).await {
            return Err(offline(" — включить по сети не получилось"));
        }
        Ok(())
    }

    /// Экран уже открыт (его показал сам зал) — ждём, пока компьютер это подтвердит, и только тогда берём деньги
    async fn finish(&self, operator: String, start: Starting) -> Result<SessionView> {
        let agreed = self.link.settled(start.pc_id(), self.options.ack).await;
        self.hall
            .ask(move |h, now| {
                if agreed {
                    return h.confirm_start(By { now, operator: &operator }, start);
                }
                let e = Error::hall(Code::PcNoAnswer, format!("«{}» не ответил — время не запущено, деньги не приняты", start.pc_name()));
                h.cancel_start(start)?;
                Err(e)
            })
            .await
    }

    /// Гость сел сам. ПИН проверяет свободное ядро: касса в это время работает
    pub async fn login(&self, pc: PcId, login: String, pin: String, accept_rules: bool) -> Result<()> {
        let question = self.hall.ask(move |h, now| h.guest_question(now, &login)).await?;
        let answer = self.check(question, pin).await?;
        let (kassa, link) = (self.clone(), self.link.clone());
        whole(async move {
            match kassa.hall.ask(move |h, now| h.begin_login(now, pc, &answer, accept_rules, link.online(pc))).await? {
                LoggedIn::Back(_) => Ok(()),
                LoggedIn::Starting(start) => kassa.finish("гость".to_owned(), start).await.map(drop),
            }
        })
        .await
    }

    /// Проверить ПИН или пароль на свободном ядре; лишние ждут своей очереди, а не памяти
    pub async fn check<Who: Send + 'static>(&self, question: Question<Who>, secret: String) -> Result<Answer<Who>> {
        let _core = self.checking.acquire().await.map_err(|_| Error::hall(Code::Stopped, "Касса закрывается"))?;
        spawn_blocking(move || question.check(&secret)).await.map_err(|_| Error::hall(Code::Internal, "Не получилось — подойдите к администратору"))
    }

    /// Гость пополняет баланс с экрана: ссылка для QR
    pub async fn topup(&self, login: String, pin: String, amount: i64) -> Result<PayLink> {
        let question = self.hall.ask(move |h, now| h.guest_question(now, &login)).await?;
        let answer = self.check(question, pin).await?;
        let guest = self.hall.ask(move |h, now| h.check_guest(now, &answer).and_then(|g| h.check_topup(amount).map(|()| g.id))).await?;
        let pay = self.topup.get().ok_or_else(|| Error::hall(Code::OnlineOff, "Онлайн-пополнение недоступно — пополните баланс у администратора"))?;
        pay(guest, amount).await
    }

    pub async fn move_session(&self, operator: String, id: SessionId, to: PcId, ignore_booking: bool) -> Result<SessionView> {
        let link = self.link.clone();
        self.hall.ask(move |h, now| h.move_session(By { now, operator: &operator }, id, to, link.online(to), ignore_booking)).await
    }

    /// Идущие сессии на компьютерах, которых нет на связи
    pub async fn offline_sessions(&self) -> Result<Vec<OfflineSession>> {
        let link = self.link.clone();
        self.hall.ask(move |h, now| h.offline_sessions(now, &link.offline(&h.pc_ids()?))).await
    }

    /// «Пауза всем, кто пропал» — с момента, когда каждый пропал
    pub async fn pause_offline(&self, operator: String, only: Option<Vec<SessionId>>) -> Result<Vec<SessionView>> {
        let link = self.link.clone();
        self.hall.ask(move |h, now| h.pause_offline(By { now, operator: &operator }, &link.offline(&h.pc_ids()?), only.as_deref())).await
    }

    /// Убрать компьютер из зала: его программа отключается
    pub async fn remove_pc(&self, operator: String, id: PcId) -> Result<()> {
        let link = self.link.clone();
        self.hall
            .ask(move |h, now| {
                h.remove_pc(By { now, operator: &operator }, id)?;
                link.revoke(id);
                Ok(())
            })
            .await
    }

    /// Включить компьютер по сети
    pub async fn wake(&self, operator: &str, pc: PcId) -> Result<()> {
        let mac = self.hall.ask(move |h, _| h.mac_of(pc)).await?;
        if (self.waker)(mac).await == 0 {
            return Err(Error::hall(Code::WakeFailed, "Команда включения не ушла: у компьютера кассы нет сети"));
        }
        let operator = operator.to_owned();
        self.hall.ask(move |h, now| h.note_wake(By { now, operator: &operator }, pc)).await
    }

    /* ---------- Разовые поручения: подтвердил — да ---------- */

    async fn confirmed(&self, pc: PcId, say: impl FnOnce(i64) -> ToPc + Send + 'static) -> bool {
        matches!(self.link.order(pc, self.options.ack, say).await, Some(FromPc::Ack { ok: true, .. }))
    }

    pub async fn message(&self, pc: PcId, text: &str) -> bool {
        let text = text.chars().take(300).collect();
        self.confirmed(pc, |id| ToPc::Message { id, text }).await
    }

    pub async fn volume(&self, pc: PcId, level: i64) -> bool {
        self.confirmed(pc, move |id| ToPc::Volume { id, level: level.clamp(0, 100) }).await
    }

    pub async fn power(&self, pc: PcId, action: PowerAction) -> bool {
        self.link.powered(pc, (self.clock)());
        self.confirmed(pc, move |id| ToPc::Power { id, action }).await
    }

    /// Снимок экрана — если администратор разрешил
    pub async fn screenshot(&self, pc: PcId) -> Result<Shot> {
        if !self.hall.ask(|h, _| h.screenshots_allowed()).await? {
            return Err(Error::hall(Code::ShotsOff, "Снимки экрана выключены. Включить: Настройки → Клуб → «Снимок экрана ПК»"));
        }
        if !self.link.online(pc) {
            return Err(Error::hall(Code::Offline, "Компьютер не на связи"));
        }
        match self.link.order(pc, self.options.shot, |id| ToPc::Shot { id }).await {
            Some(FromPc::Shot { ok: true, mime: Some(mime), data: Some(data), width, height, .. }) if !data.is_empty() => {
                Ok(Shot { mime, data, width, height, at: (self.clock)() })
            }
            Some(FromPc::Shot { error, .. }) => Err(Error::hall(Code::ShotFailed, error.unwrap_or_else(|| "Компьютер не смог сделать снимок".to_owned()))),
            _ => Err(Error::hall(Code::ShotTimeout, "Компьютер не прислал снимок. Возможно, на нём старая версия программы — обновите её")),
        }
    }

    /* ---------- Что известно о компьютере ---------- */

    pub fn online(&self, pc: PcId) -> bool {
        self.link.online(pc)
    }

    pub fn presence(&self, pc: PcId) -> Presence {
        self.link.presence(pc)
    }

    pub fn lost_at(&self, pc: PcId) -> Option<i64> {
        self.link.lost_at(pc)
    }

    pub fn reported(&self, pc: PcId) -> Option<Reported> {
        self.link.reported(pc)
    }

    pub fn games(&self, pc: PcId) -> Option<GamesReport> {
        self.link.games(pc)
    }

    pub fn blocked(&self, pc: PcId) -> Vec<Blocked> {
        self.link.blocked(pc)
    }

    /// Касса закрывается: отпустить компьютеры, доделать начатое, закрыть базу
    pub async fn close(&self) {
        self.link.close_all();
        self.hall.close().await;
    }
}

/// Довести до конца, даже если ждать ответа уже некому
async fn whole<T: Send + 'static>(work: impl Future<Output = Result<T>> + Send + 'static) -> Result<T> {
    tokio::spawn(work).await.unwrap_or_else(|_| Err(Error::hall(Code::Internal, "Не получилось — подойдите к администратору")))
}
