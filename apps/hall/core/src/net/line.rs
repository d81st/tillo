//! Один компьютер на связи — одна задача. [`greet`] говорит с тем, кто ещё не назвал себя, [`serve`] — с тем, кто назвал.

use std::collections::HashMap;
use std::time::Duration;

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use serde_json::json;
use tokio::sync::{mpsc, oneshot};
use tokio::time::{Instant, MissedTickBehavior, interval_at, timeout};

use super::kassa::Kassa;
use super::link::{BadCode, GamesReport, Order, Reported, Screen, Seat};
use crate::errors::{Code, Error, Result};
use crate::hall::By;
use crate::hall::{GameId, PcId};
use crate::protocol::{FromPc, NetKind, PROTOCOL_VERSION, ToPc, close};

/// До ключа — только короткие сообщения: большой пакет — чужая программа в сети
const GREETING_MAX: usize = 16 * 1024;
const MAX_BAD_MESSAGES: u32 = 3;
const MAX_PAIR_TRIES: u32 = 5;
/// Компьютер не забирает отправленное столько времени — считаем, что связи нет
const SEND_TIMEOUT: Duration = Duration::from_secs(10);
/// Сколько просьб гостя (вход, выход, пополнение) может ждать очереди
const GUEST_QUEUE: usize = 4;
/// Сбой кассы на сообщении от компьютера: пусть переподключится и начнёт с чистого состояния
const INTERNAL: u16 = 1011;

const WIFI_OFF: &str = "Компьютер подключён по Wi-Fi — подключите сетевой кабель. Разрешить Wi-Fi может администратор: в кассе Настройки → «Сеть зала»";

/// Почему закончили разговор
enum End {
    /// Связь пропала сама
    Gone,
    Close(u16, &'static str),
}

type Talk<T> = std::result::Result<T, End>;

/// Соединение: то, что умеет и до знакомства, и после
struct Wire(WebSocket);

impl Wire {
    async fn send(&mut self, m: Message) -> Talk<()> {
        match timeout(SEND_TIMEOUT, self.0.send(m)).await {
            Ok(Ok(())) => Ok(()),
            _ => Err(End::Gone),
        }
    }

    async fn say(&mut self, m: &ToPc) -> Talk<()> {
        self.send(Message::Text(json!(m).to_string().into())).await
    }

    async fn error(&mut self, code: &str, message: impl Into<String>) -> Talk<()> {
        self.say(&ToPc::Error { code: code.to_owned(), message: message.into() }).await
    }

    async fn next(&mut self) -> Talk<Message> {
        match self.0.recv().await {
            Some(Ok(Message::Close(_)) | Err(_)) | None => Err(End::Gone),
            Some(Ok(m)) => Ok(m),
        }
    }

    async fn finish(mut self, end: End) {
        if let End::Close(code, reason) = end {
            let bye = Message::Close(Some(CloseFrame { code, reason: reason.into() }));
            drop(self.send(bye).await);
            // Дать компьютеру прочитать код и закрыть со своей стороны
            drop(timeout(Duration::from_secs(1), async { while self.next().await.is_ok() {} }).await);
        }
    }
}

/// Не разобрали сообщение; несколько подряд — это не наша программа
struct Patience(u32);

impl Patience {
    async fn read(&mut self, wire: &mut Wire, text: &str) -> Talk<Option<FromPc>> {
        let m = FromPc::parse(text);
        if m.is_none() {
            wire.error("BAD_MESSAGE", "Непонятное сообщение").await?;
            self.0 += 1;
            if self.0 >= MAX_BAD_MESSAGES {
                return Err(End::Close(close::REJECTED, "bad messages"));
            }
        }
        Ok(m)
    }
}

/// Компьютер назвал себя: кто он и что ему сказать первым
struct Known {
    seat: Seat,
    screen: Screen,
    hall_id: String,
}

pub(super) async fn attend(ws: WebSocket, kassa: Kassa) {
    let mut wire = Wire(ws);
    let mut patience = Patience(0);
    let known = {
        // Знакомиться одновременно может ограниченное число: чужая программа не займёт кассу пустыми соединениями
        let Ok(_place) = kassa.greeting.try_acquire() else { return };
        match timeout(kassa.options.hello, greet(&mut wire, &mut patience, &kassa)).await {
            Ok(Ok(known)) => known,
            Ok(Err(end)) => return wire.finish(end).await,
            Err(_) => return wire.finish(End::Close(close::REJECTED, "no hello")).await,
        }
    };
    let (pc, serial) = (known.seat.pc, known.seat.serial);
    let mut last_seen = (kassa.clock)();
    let end = serve(&mut wire, patience, &kassa, known, &mut last_seen).await.err().unwrap_or(End::Gone);
    if let Some((at, power)) = kassa.link.leave(pc, serial, last_seen, (kassa.clock)())
        && let Err(e) = kassa.hall.ask(move |h, _| h.link_lost(pc, at, power)).await
    {
        tracing::error!("[link] обрыв компьютера {pc} не записан: {e}");
    }
    wire.finish(end).await;
}

/* ============================== Знакомство ============================== */

async fn greet(wire: &mut Wire, patience: &mut Patience, kassa: &Kassa) -> Talk<Known> {
    let mut tries = 0;
    loop {
        let text = match wire.next().await? {
            Message::Text(t) if t.len() <= GREETING_MAX => t,
            Message::Text(_) | Message::Binary(_) => return Err(End::Close(close::REJECTED, "too big")),
            _ => continue,
        };
        match patience.read(wire, &text).await? {
            None => {}
            Some(FromPc::Pair { code, machine, version, net }) => {
                if let Some(known) = pair(wire, kassa, code, Machine { name: machine, version, net }).await? {
                    return Ok(known);
                }
                tries += 1;
                if tries >= MAX_PAIR_TRIES {
                    return Err(End::Close(close::REJECTED, "too many codes"));
                }
            }
            Some(FromPc::Hello { key, machine, version, net }) => return hello(wire, kassa, key, Machine { name: machine, version, net }).await,
            Some(_) => wire.error("NO_HELLO", "Сначала код или ключ").await?,
        }
    }
}

struct Machine {
    name: String,
    version: String,
    net: Option<NetKind>,
}

/// Поломка кассы: компьютеру — «попробуй ещё раз», подробности — в журнал
fn broken(e: &Error) -> End {
    tracing::error!("[link] {e}");
    End::Close(INTERNAL, "internal")
}

async fn wifi_blocked(kassa: &Kassa, net: Option<NetKind>) -> Talk<bool> {
    Ok(net == Some(NetKind::Wifi) && !kassa.hall.ask(|h, _| h.wifi_allowed()).await.map_err(|e| broken(&e))?)
}

/// Код из кассы → постоянный ключ. `None` — код не подошёл, можно ввести другой
async fn pair(wire: &mut Wire, kassa: &Kassa, code: String, m: Machine) -> Talk<Option<Known>> {
    // Код при этом не тратится
    if wifi_blocked(kassa, m.net).await? {
        wire.error("WIFI_OFF", WIFI_OFF).await?;
        return Err(End::Close(close::REJECTED, "wifi"));
    }
    let now = (kassa.clock)();
    if kassa.link.codes_closed(now) {
        wire.error("BAD_CODE", "Слишком много неверных кодов — приём кодов закрыт на несколько минут. Попробуйте позже").await?;
        return Err(End::Close(close::REJECTED, "pair locked"));
    }
    let (name, version) = (m.name.clone(), m.version.clone());
    let paired = kassa.hall.ask(move |h, now| h.claim_code(now, &code, &name, &version)).await.map_err(|e| broken(&e))?;
    let Some(p) = paired else {
        wire.error("BAD_CODE", "Код не подошёл или устарел — возьмите в кассе новый").await?;
        if kassa.link.bad_code(now) == BadCode::Flood {
            let note = json!({ "fails": 15, "minutes": 5 });
            kassa.hall.ask(move |h, now| h.note_pc(By { now, operator: "" }, "pc.pair_flood", None, &note)).await.map_err(|e| broken(&e))?;
        }
        return Ok(None);
    };
    wire.say(&ToPc::Paired { key: p.key, pc_name: p.name }).await?;
    join(kassa, p.pc_id, m).await.map(Some)
}

async fn hello(wire: &mut Wire, kassa: &Kassa, key: String, m: Machine) -> Talk<Known> {
    let Some((pc, name)) = kassa.hall.ask(move |h, _| h.pc_by_key(&key)).await.map_err(|e| broken(&e))? else {
        wire.error("BAD_KEY", "Компьютер отключён от кассы — подключите его заново кодом").await?;
        return Err(End::Close(close::REVOKED, "bad key"));
    };
    if wifi_blocked(kassa, m.net).await? {
        kassa.link.refuse_wifi(pc);
        wire.error("WIFI_OFF", WIFI_OFF).await?;
        return Err(End::Close(close::REJECTED, "wifi"));
    }
    // Диск склонировали вместе с программой: два компьютера с одним ключом показывали бы одну и ту же сессию
    if kassa.link.machine(pc).is_some_and(|other| !other.is_empty() && !m.name.is_empty() && other != m.name) {
        let note = json!({ "machine": m.name });
        kassa.hall.ask(move |h, now| h.note_pc(By { now, operator: "" }, "pc.clone", Some(pc), &note)).await.map_err(|e| broken(&e))?;
        let text = format!("Этот ключ уже занят: «{name}» сейчас на связи. Похоже, диск скопирован с него — подключите этот компьютер своим кодом");
        wire.error("BAD_KEY", text).await?;
        return Err(End::Close(close::REVOKED, "clone"));
    }
    join(kassa, pc, m).await
}

/// Занять место компьютера. Экран считает и место выдаёт один и тот же поток, одним действием — между ними ничего не случится
async fn join(kassa: &Kassa, pc: PcId, m: Machine) -> Talk<Known> {
    let link = kassa.link.clone();
    let known = kassa.hall.ask(move |h, now| {
        h.pc_connected(now, pc, &m.name, &m.version)?;
        let hall_id = h.hall_id()?;
        let state = h.screens(now, &[pc].into())?.pop().ok_or_else(|| Error::hall(Code::PcNotFound, "Компьютер не найден"))?.1;
        let seat = link.join(pc, m.name, m.net, state);
        let screen = seat.screen.borrow().clone();
        Ok(Known { seat, screen, hall_id })
    });
    known.await.map_err(|e| broken(&e))
}

/* ============================== Работа ============================== */

/// Состояние отправлено, компьютер его ещё не подтвердил
struct Flying {
    id: i64,
    rev: u64,
    at: Instant,
}

/// Чего хочет гость за компьютером
enum Wish {
    Login { id: i64, login: String, pin: String, accept_rules: bool },
    Logout { id: i64 },
    Topup { id: i64, login: String, pin: String, amount: i64 },
}

async fn serve(wire: &mut Wire, mut patience: Patience, kassa: &Kassa, known: Known, last_seen: &mut i64) -> Talk<()> {
    let Known { mut seat, screen, hall_id } = known;
    let clock = &kassa.clock;
    wire.say(&ToPc::Welcome { protocol: PROTOCOL_VERSION, server_time: clock(), state: Box::new((*screen.state).clone()), hall_id }).await?;

    // Вход и пополнение ждут компьютер, другое ядро или сайт — отдельной задачей и по одному: перебирать ПИН пачкой нельзя
    let (wishes, inbox) = mpsc::channel(GUEST_QUEUE);
    let (results, mut answers) = mpsc::channel(GUEST_QUEUE);
    tokio::spawn(guest_desk(kassa.clone(), seat.pc, inbox, results));

    let mut ids = 0;
    let mut flying: Option<Flying> = None;
    let mut waiting: HashMap<i64, oneshot::Sender<FromPc>> = HashMap::new();
    let mut alive = true;
    let mut beat = interval_at(Instant::now() + kassa.options.ping, kassa.options.ping);
    beat.set_missed_tick_behavior(MissedTickBehavior::Delay);

    loop {
        // Отправить последнее нужное состояние: промежуточные, если они были, уже не нужны
        let mut show = false;
        tokio::select! {
            changed = seat.screen.changed() => match changed {
                Ok(()) => show = true,
                Err(_) => return Err(closed(&mut seat)),
            },
            order = seat.orders.recv() => match order {
                Some(Order::Do { say, reply }) => {
                    ids += 1;
                    waiting.insert(ids, reply);
                    wire.say(&say(ids)).await?;
                }
                Some(Order::Close(code, reason)) => return Err(End::Close(code, reason)),
                None => return Err(End::Close(close::REPLACED, "replaced")),
            },
            Ok(()) = seat.spent.changed() => {
                let spent = seat.spent.borrow_and_update().clone();
                if let Some(s) = spent {
                    wire.say(&ToPc::Spent { session_id: s.session_id, minutes: s.minutes, sum: s.sum }).await?;
                }
            }
            Some(answer) = answers.recv() => wire.say(&answer).await?,
            _ = beat.tick() => {
                if !alive {
                    return Err(End::Gone);
                }
                alive = false;
                wire.send(Message::Ping(Vec::new().into())).await?;
                waiting.retain(|_, reply| !reply.is_closed());
                // Отказал или не ответил вовремя — экран мог остаться открытым после конца сессии: повторяем, пока не подтвердит
                show = flying.as_ref().is_some_and(|f| f.at.elapsed() > kassa.options.ack);
            }
            message = wire.next() => {
                (alive, *last_seen) = (true, clock());
                match message? {
                    Message::Text(text) => {
                        let Some(m) = patience.read(wire, &text).await? else { continue };
                        match m {
                            FromPc::Ack { id, ok, .. } if flying.as_ref().is_some_and(|f| f.id == id) => {
                                if let Some(f) = &flying {
                                    seat.applied.send_replace(super::link::Applied { rev: f.rev, ok });
                                }
                                if ok {
                                    flying = None;
                                }
                            }
                            FromPc::Ack { id, .. } | FromPc::Shot { id, .. } => {
                                if let Some(reply) = waiting.remove(&id) {
                                    drop(reply.send(m));
                                }
                            }
                            FromPc::Login { id, login, pin, accept_rules } => wish(wire, &wishes, id, Wish::Login { id, login, pin, accept_rules }).await?,
                            FromPc::Logout { id } => wish(wire, &wishes, id, Wish::Logout { id }).await?,
                            FromPc::Topup { id, login, pin, amount } => wish(wire, &wishes, id, Wish::Topup { id, login, pin, amount }).await?,
                            other => report(kassa, &seat, other).await.map_err(|e| broken(&e))?,
                        }
                    }
                    Message::Binary(_) => return Err(End::Close(close::REJECTED, "too big")),
                    _ => {}
                }
            }
        }
        if show {
            let s = seat.screen.borrow_and_update().clone();
            ids += 1;
            flying = Some(Flying { id: ids, rev: s.rev, at: Instant::now() });
            wire.say(&ToPc::State { id: ids, server_time: clock(), state: Box::new((*s.state).clone()) }).await?;
        }
    }
}

/// Касса убрала это подключение: с кодом, если его назвали, иначе — потому что компьютер подключился заново
fn closed(seat: &mut Seat) -> End {
    while let Ok(order) = seat.orders.try_recv() {
        if let Order::Close(code, reason) = order {
            return End::Close(code, reason);
        }
    }
    End::Close(close::REPLACED, "replaced")
}

/// То, на что компьютер не ждёт ответа
async fn report(kassa: &Kassa, seat: &Seat, m: FromPc) -> Result<()> {
    let (pc, now) = (seat.pc, (kassa.clock)());
    match m {
        FromPc::Status { locked, session_id, update, sound, hardware, sensors } => {
            kassa.link.set_reported(pc, seat.serial, Reported { locked, session_id, at: now, sound: sound.flatten(), update: update.flatten(), sensors });
            if let Some(told) = hardware {
                kassa.hall.ask(move |h, now| h.note_hardware(now, pc, told)).await?;
            }
        }
        FromPc::Games { installed, found } => kassa.link.set_games(pc, seat.serial, GamesReport { installed, found, at: now }),
        FromPc::Blocked { name, path } => {
            if kassa.link.set_blocked(pc, seat.serial, &name, &path, now) {
                let note = json!({ "name": name, "path": path });
                kassa.hall.ask(move |h, now| h.note_pc(By { now, operator: "" }, "pc.blocked", Some(pc), &note)).await?;
            }
        }
        FromPc::Call {} => kassa.hall.ask(move |h, now| h.call_admin(now, pc)).await?,
        FromPc::Launch { game_id, at } => kassa.hall.ask(move |h, now| h.game_launched(now, pc, GameId(game_id), at)).await?,
        // Второе знакомство на том же соединении ничего не меняет
        _ => {}
    }
    Ok(())
}

fn refused(id: i64, e: &Error) -> ToPc {
    let (code, message) = match e {
        Error::Hall { code, message } => (*code, message.clone()),
        broken => {
            tracing::error!("[link] {broken}");
            (Code::Internal, "Не получилось — подойдите к администратору".to_owned())
        }
    };
    ToPc::Result { id, ok: false, code: Some(code.to_string()), message: Some(message), pay_url: None, amount: None, expires_at: None }
}

async fn wish(wire: &mut Wire, desk: &mpsc::Sender<Wish>, id: i64, w: Wish) -> Talk<()> {
    match desk.try_send(w) {
        Ok(()) => Ok(()),
        Err(_) => wire.say(&refused(id, &Error::hall(Code::Busy, "Подождите: касса ещё отвечает на прошлую просьбу"))).await,
    }
}

async fn guest_desk(kassa: Kassa, pc: PcId, mut inbox: mpsc::Receiver<Wish>, results: mpsc::Sender<ToPc>) {
    let done = |id| ToPc::Result { id, ok: true, code: None, message: None, pay_url: None, amount: None, expires_at: None };
    while let Some(w) = inbox.recv().await {
        let answer = match w {
            Wish::Login { id, login, pin, accept_rules } => kassa.login(pc, login, pin, accept_rules).await.map_or_else(|e| refused(id, &e), |()| done(id)),
            Wish::Logout { id } => kassa.hall.ask(move |h, now| h.logout(now, pc)).await.map_or_else(|e| refused(id, &e), |_| done(id)),
            Wish::Topup { id, login, pin, amount } => match kassa.topup(login, pin, amount).await {
                Ok(p) => {
                    ToPc::Result { id, ok: true, code: None, message: None, pay_url: Some(p.pay_url), amount: Some(p.amount), expires_at: Some(p.expires_at) }
                }
                Err(e) => refused(id, &e),
            },
        };
        // Соединения уже нет — отвечать некому, но начатое доведено до конца
        drop(results.send(answer).await);
    }
}
