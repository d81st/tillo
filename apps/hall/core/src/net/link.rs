//! Кто сейчас на связи и что нужно на экране каждого.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::timeout;

use crate::hall::PcId;
use crate::hall::{Offline, Presence, SpentNow};
use crate::protocol::{FoundGame, FromPc, NetKind, PcState, Sensors, Sound, ToPc, UpdateReport, close};

/// Windows выключается не мгновенно: ждёт программы, ставит обновления
const POWER_WINDOW_MS: i64 = 5 * 60_000;
/// Пауза «с момента пропажи» не уходит назад дальше этого: пропажу касса замечает пингом
const LOST_BACK_MS: i64 = 15_000;
/// Шесть цифр нельзя перебирать, переподключаясь: неверные коды считаются со всей сети
const PAIR_FAILS_WINDOW_MS: i64 = 10 * 60_000;
const PAIR_FAILS_MAX: usize = 15;
const PAIR_LOCK_MS: i64 = 5 * 60_000;
const BLOCKED_MAX: usize = 50;

/// Нужное состояние экрана и его номер: по номеру видно, до какого компьютер дошёл
#[derive(Debug, Clone)]
pub(super) struct Screen {
    pub rev: u64,
    pub state: Arc<PcState>,
}

/// До какого состояния компьютер дошёл и согласился ли с ним
#[derive(Debug, Clone, Copy)]
pub(super) struct Applied {
    pub rev: u64,
    pub ok: bool,
}

/// Разовое поручение компьютеру. Ответ приходит в `reply`; оборвалась связь — `reply` исчезает, и ждущий узнаёт сразу
pub(super) enum Order {
    Do { say: Box<dyn FnOnce(i64) -> ToPc + Send>, reply: oneshot::Sender<FromPc> },
    Close(u16, &'static str),
}

/// Что компьютер сообщил о себе последний раз
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reported {
    pub locked: bool,
    pub session_id: Option<String>,
    pub at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sound: Option<Sound>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub update: Option<UpdateReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sensors: Option<Sensors>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GamesReport {
    pub installed: Vec<i64>,
    pub found: Vec<FoundGame>,
    pub at: i64,
}

/// Программа, которую компьютер закрыл (запуск только из списка)
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Blocked {
    pub name: String,
    pub path: String,
    pub count: u32,
    pub at: i64,
}

/// Компьютер на связи — со стороны кассы
struct Line {
    /// Какое по счёту подключение: старое не должно закрыть новое
    serial: u64,
    machine: String,
    net: Option<NetKind>,
    screen: watch::Sender<Screen>,
    spent: watch::Sender<Option<SpentNow>>,
    applied: watch::Receiver<Applied>,
    orders: mpsc::Sender<Order>,
    reported: Option<Reported>,
    games: Option<GamesReport>,
    blocked: Vec<Blocked>,
}

/// Тот же компьютер — со стороны его задачи
pub(super) struct Seat {
    pub pc: PcId,
    pub serial: u64,
    pub screen: watch::Receiver<Screen>,
    pub spent: watch::Receiver<Option<SpentNow>>,
    pub applied: watch::Sender<Applied>,
    pub orders: mpsc::Receiver<Order>,
}

/// Можно ли сейчас принимать коды
#[derive(Debug, PartialEq, Eq)]
pub(super) enum BadCode {
    Counted,
    /// Неверных кодов столько, что приём закрыт для всех
    Flood,
}

#[derive(Default)]
struct State {
    lines: HashMap<PcId, Line>,
    lost: HashMap<PcId, i64>,
    /// Когда компьютер выключили из кассы: пропажа сразу после этого — не обрыв
    powered: HashMap<PcId, i64>,
    refused_wifi: HashSet<PcId>,
    bad_codes: Vec<i64>,
    codes_closed_until: i64,
}

#[derive(Clone)]
pub(super) struct Link {
    state: Arc<Mutex<State>>,
    serials: Arc<AtomicU64>,
    /// Меняется при каждом подключении: кто ждёт компьютер, тот просыпается сам
    came: watch::Sender<u64>,
}

impl Link {
    pub fn new() -> Self {
        Self { state: Arc::default(), serials: Arc::default(), came: watch::Sender::new(0) }
    }

    /// Замок держится на время чтения или записи пары полей и никогда — через ожидание
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Новые экраны от зала. Такой же, как был, — не отправляется
    pub fn show(&self, screens: Vec<(PcId, PcState)>) {
        let state = self.state();
        for (pc, new) in screens {
            let Some(line) = state.lines.get(&pc) else { continue };
            line.screen.send_if_modified(|s| {
                let changed = *s.state != new;
                if changed {
                    *s = Screen { rev: s.rev + 1, state: Arc::new(new) };
                }
                changed
            });
        }
    }

    /// Гость без лимита видит, на сколько наиграл; одинаковое не шлём
    pub fn show_spent(&self, list: Vec<SpentNow>) {
        let state = self.state();
        for s in list {
            if let Some(line) = state.lines.get(&s.pc_id) {
                line.spent.send_if_modified(|was| {
                    let changed = was.as_ref() != Some(&s);
                    if changed {
                        *was = Some(s);
                    }
                    changed
                });
            }
        }
    }

    /// Компьютер назвал себя. Зовёт поток-хозяин зала сразу после того, как посчитал экран: ни одно изменение между
    /// этими двумя событиями не потеряется. Прежнее подключение этого компьютера закрывается само — его ящик исчез
    pub fn join(&self, pc: PcId, machine: String, net: Option<NetKind>, state: PcState) -> Seat {
        let serial = self.serials.fetch_add(1, Ordering::Relaxed);
        let (screen_tx, screen) = watch::channel(Screen { rev: 1, state: Arc::new(state) });
        let (spent_tx, spent) = watch::channel(None);
        // Экран из приветствия компьютер применяет без отдельного подтверждения
        let (applied, applied_rx) = watch::channel(Applied { rev: 1, ok: true });
        let (orders_tx, orders) = mpsc::channel(32);
        let mut s = self.state();
        s.lost.remove(&pc);
        s.powered.remove(&pc);
        s.refused_wifi.remove(&pc);
        let line = Line {
            serial,
            machine,
            net,
            screen: screen_tx,
            spent: spent_tx,
            applied: applied_rx,
            orders: orders_tx,
            reported: None,
            games: None,
            blocked: Vec::new(),
        };
        s.lines.insert(pc, line);
        drop(s);
        self.came.send_modify(|n| *n += 1);
        Seat { pc, serial, screen, spent, applied, orders }
    }

    /// Связь оборвалась. `None` — это подключение уже заменено новым или закрыто кассой; иначе — с какого момента
    /// компьютера нет и не выключили ли его из кассы
    pub fn leave(&self, pc: PcId, serial: u64, last_seen: i64, now: i64) -> Option<(i64, bool)> {
        let mut s = self.state();
        if s.lines.get(&pc)?.serial != serial {
            return None;
        }
        s.lines.remove(&pc);
        let at = last_seen.max(now - LOST_BACK_MS);
        s.lost.insert(pc, at);
        let power = s.powered.remove(&pc).is_some_and(|t| now - t < POWER_WINDOW_MS);
        Some((at, power))
    }

    /// Отключить компьютер: ключ больше не действует
    pub fn revoke(&self, pc: PcId) {
        if let Some(line) = self.state().lines.remove(&pc) {
            drop(line.orders.try_send(Order::Close(close::REVOKED, "revoked")));
        }
    }

    pub fn close_all(&self) {
        self.state().lines.clear();
    }

    pub fn online(&self, pc: PcId) -> bool {
        self.state().lines.contains_key(&pc)
    }

    /// Имя машины, которая сейчас на связи под этим компьютером
    pub fn machine(&self, pc: PcId) -> Option<String> {
        self.state().lines.get(&pc).map(|l| l.machine.clone())
    }

    pub fn presence(&self, pc: PcId) -> Presence {
        let s = self.state();
        let line = s.lines.get(&pc);
        Presence { online: line.is_some(), net: line.and_then(|l| l.net), wifi_refused: s.refused_wifi.contains(&pc) }
    }

    /// С какого момента компьютера нет; на связи или с запуска не подключался — пусто
    pub fn lost_at(&self, pc: PcId) -> Option<i64> {
        self.state().lost.get(&pc).copied()
    }

    pub fn offline(&self, pcs: &[PcId]) -> Vec<Offline> {
        let s = self.state();
        pcs.iter().filter(|pc| !s.lines.contains_key(pc)).map(|pc| Offline { pc_id: *pc, since: s.lost.get(pc).copied() }).collect()
    }

    pub fn refuse_wifi(&self, pc: PcId) {
        self.state().refused_wifi.insert(pc);
    }

    pub fn codes_closed(&self, now: i64) -> bool {
        now < self.state().codes_closed_until
    }

    pub fn bad_code(&self, now: i64) -> BadCode {
        let mut s = self.state();
        s.bad_codes.retain(|t| now - t < PAIR_FAILS_WINDOW_MS);
        s.bad_codes.push(now);
        if s.bad_codes.len() < PAIR_FAILS_MAX {
            return BadCode::Counted;
        }
        s.bad_codes.clear();
        s.codes_closed_until = now + PAIR_LOCK_MS;
        BadCode::Flood
    }

    pub fn reported(&self, pc: PcId) -> Option<Reported> {
        self.state().lines.get(&pc)?.reported.clone()
    }

    pub fn games(&self, pc: PcId) -> Option<GamesReport> {
        self.state().lines.get(&pc)?.games.clone()
    }

    pub fn blocked(&self, pc: PcId) -> Vec<Blocked> {
        self.state().lines.get(&pc).map(|l| l.blocked.clone()).unwrap_or_default()
    }

    /// Записать, что компьютер сообщил о себе
    fn note<T>(&self, pc: PcId, serial: u64, f: impl FnOnce(&mut Line) -> T) -> Option<T> {
        self.state().lines.get_mut(&pc).filter(|l| l.serial == serial).map(f)
    }

    /// Показания приходят раз в минуту, статус — чаще: последние показания остаются
    pub fn set_reported(&self, pc: PcId, serial: u64, r: Reported) {
        self.note(pc, serial, |l| {
            let last = l.reported.take().and_then(|old| old.sensors);
            l.reported = Some(Reported { sensors: r.sensors.or(last), ..r });
        });
    }

    pub fn set_games(&self, pc: PcId, serial: u64, g: GamesReport) {
        self.note(pc, serial, |l| l.games = Some(g));
    }

    /// Компьютер закрыл программу. Да — пора записать в журнал: не чаще раза в минуту на программу
    pub fn set_blocked(&self, pc: PcId, serial: u64, name: &str, path: &str, now: i64) -> bool {
        let key = path.to_lowercase();
        self.note(pc, serial, |l| {
            if let Some(b) = l.blocked.iter_mut().find(|b| b.path.to_lowercase() == key) {
                let write = now - b.at > 60_000;
                *b = Blocked { name: name.to_owned(), path: path.to_owned(), count: b.count + 1, at: now };
                return write;
            }
            if l.blocked.len() >= BLOCKED_MAX {
                l.blocked.remove(0);
            }
            l.blocked.push(Blocked { name: name.to_owned(), path: path.to_owned(), count: 1, at: now });
            true
        })
        .unwrap_or(false)
    }

    /// Дошёл ли компьютер до состояния, которое нужно сейчас (или более нового). Отказал, пропал, не успел — нет
    pub async fn settled(&self, pc: PcId, within: Duration) -> bool {
        let Some((want, mut applied)) = self.state().lines.get(&pc).map(|l| (l.screen.borrow().rev, l.applied.clone())) else { return false };
        matches!(timeout(within, applied.wait_for(|a| a.rev >= want)).await, Ok(Ok(a)) if a.ok)
    }

    /// Дождаться, пока компьютер подключится
    pub async fn wait_online(&self, pc: PcId, within: Duration) -> bool {
        let mut came = self.came.subscribe();
        let wait = async { while !self.online(pc) && came.changed().await.is_ok() {} };
        timeout(within, wait).await.is_ok() && self.online(pc)
    }

    /// Поручить компьютеру разовое дело и дождаться ответа
    pub async fn order(&self, pc: PcId, within: Duration, say: impl FnOnce(i64) -> ToPc + Send + 'static) -> Option<FromPc> {
        let orders = self.state().lines.get(&pc)?.orders.clone();
        let (reply, answer) = oneshot::channel();
        timeout(within, async {
            orders.send(Order::Do { say: Box::new(say), reply }).await.ok()?;
            answer.await.ok()
        })
        .await
        .ok()?
    }

    pub fn powered(&self, pc: PcId, now: i64) {
        self.state().powered.insert(pc, now);
    }
}
