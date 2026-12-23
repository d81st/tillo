//! Рука Rust в проверке связи (`cases/link.test.ts`): настоящая касса с портом; что сделать с залом — строками JSON на
//! входе, ответ на каждое — строкой на выходе. Компьютеры подключаются к ней сами, как к сервису на Node.js.
#![allow(clippy::unwrap_used, reason = "инструмент проверки: упасть — это и есть ответ")]

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::{Value, json};
use tillo_hall_core::backup::Backups;
use tillo_hall_core::db::Db;
use tillo_hall_core::errors::{Error, Result};
use tillo_hall_core::hall::{Buy, By, GuestEdit, Hall, NewGuest, Payment, Switch};
use tillo_hall_core::hall::{GuestId, PcId, SessionId};
use tillo_hall_core::license::PublicKey;
use tillo_hall_core::net::api::{App, Gate, House};
use tillo_hall_core::net::site::{Cloud, SiteOptions};
use tillo_hall_core::net::ui::Ui;
use tillo_hall_core::net::{Kassa, NewSession, Options, PayLink, cert, discovery::Discovery, front};
use tillo_hall_core::protocol::PowerAction;
use tillo_hall_core::updates::Updates;
use tokio::io::{AsyncBufReadExt, BufReader, stdin};
use tokio::net::TcpListener;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Op {
    /// Сдвинуть часы кассы, мс
    Clock {
        shift: i64,
    },
    Tick,
    AddPc {
        name: String,
        mac: String,
    },
    NewCode {
        id: PcId,
    },
    RemovePc {
        id: PcId,
    },
    Enroll,
    Tariff {
        zone: String,
        hourly_rate: i64,
    },
    OpenShift,
    CurrentShift,
    CloseShift,
    AddGuest {
        guest: NewGuest,
    },
    EditGuest {
        id: GuestId,
        edit: GuestEdit,
    },
    TopUp {
        id: GuestId,
        cash: i64,
    },
    GuestBalance {
        id: GuestId,
    },
    Switch {
        what: Switch,
        on: bool,
    },
    Start {
        pc_id: PcId,
        purchase: Option<Buy>,
        payment: Payment,
    },
    Stop {
        id: SessionId,
        payment: Payment,
    },
    Session {
        id: SessionId,
    },
    Move {
        id: SessionId,
        to: PcId,
    },
    PauseOffline,
    Offline,
    Message {
        id: PcId,
        text: String,
    },
    Volume {
        id: PcId,
        level: i64,
    },
    Power {
        id: PcId,
        action: PowerAction,
    },
    Screenshot {
        id: PcId,
    },
    Wake {
        id: PcId,
    },
    /// Что ответит сеть на команду включения
    WakeWorks {
        on: bool,
    },
    About {
        id: PcId,
    },
    Events,
    LinkHistory,
    Spent,
    /// Действие, в котором сервер ломается
    Panic,
}

struct Desk {
    kassa: Kassa,
    shift: Arc<AtomicI64>,
    wake_works: Arc<AtomicBool>,
}

const WHO: &str = "Кассир";

impl Desk {
    async fn hall<T: serde::Serialize + Send + 'static>(&self, f: impl FnOnce(&mut Hall, By) -> Result<T> + Send + 'static) -> Result<Value> {
        self.kassa.hall.ask(move |h, now| f(h, By { now, operator: WHO }).map(|v| json!(v))).await
    }

    async fn run(&self, op: Op) -> Result<Value> {
        let k = &self.kassa;
        let who = || WHO.to_owned();
        match op {
            Op::Clock { shift } => Ok(json!(self.shift.fetch_add(shift, Ordering::SeqCst))),
            Op::Tick => k.tick().await.map(|()| Value::Null),
            Op::AddPc { name, mac } => self.hall(move |h, by| h.add_pc(by, &name, "", &mac)).await,
            Op::NewCode { id } => self.hall(move |h, by| h.new_pair_code(by.now, id)).await,
            Op::RemovePc { id } => k.remove_pc(who(), id).await.map(|()| Value::Null),
            Op::Enroll => self.hall(|h, by| h.start_enrollment(by, "")).await,
            Op::Tariff { zone, hourly_rate } => self.hall(move |h, by| h.set_tariff(by, &zone, hourly_rate, &[])).await,
            Op::OpenShift => self.hall(|h, by| h.open_shift(by, 0)).await,
            Op::CurrentShift => self.hall(|h, _| h.current_shift()).await,
            Op::CloseShift => self.hall(|h, by| h.close_shift(by, 0, "")).await,
            Op::AddGuest { guest } => self.hall(move |h, by| h.add_guest(by, &guest)).await,
            Op::EditGuest { id, edit } => self.hall(move |h, by| h.edit_guest(by, id, &edit)).await,
            Op::TopUp { id, cash } => self.hall(move |h, by| h.top_up(by, id, &Payment { cash, ..Payment::default() }, "", true)).await,
            Op::GuestBalance { id } => self.hall(move |h, by| h.guest(id, by.now).map(|g| (g.balance, g.debt))).await,
            Op::Switch { what, on } => self.hall(move |h, by| h.set_switch(by, what, on)).await,
            Op::Start { pc_id, purchase, payment } => {
                let s =
                    NewSession { pc_id, guest_name: "Гость".to_owned(), guest_id: None, booking_id: None, ignore_booking: false, buy: purchase, payment };
                k.start(who(), s).await.map(|v| json!(v))
            }
            Op::Stop { id, payment } => self.hall(move |h, by| h.stop_session(by, id, &payment, None)).await,
            Op::Session { id } => self.hall(move |h, by| h.session(id, by.now)).await,
            Op::Move { id, to } => k.move_session(who(), id, to, false).await.map(|v| json!(v)),
            Op::PauseOffline => k.pause_offline(who(), None).await.map(|v| json!(v.len())),
            Op::Offline => k.offline_sessions().await.map(|v| json!(v)),
            Op::Message { id, text } => Ok(json!(k.message(id, &text).await)),
            Op::Volume { id, level } => Ok(json!(k.volume(id, level).await)),
            Op::Power { id, action } => Ok(json!(k.power(id, action).await)),
            Op::Screenshot { id } => k.screenshot(id).await.map(|v| json!({ "mime": v.mime, "size": v.data.len(), "width": v.width })),
            Op::Wake { id } => k.wake(WHO, id).await.map(|()| Value::Null),
            Op::WakeWorks { on } => {
                self.wake_works.store(on, Ordering::SeqCst);
                Ok(Value::Null)
            }
            Op::About { id } => Ok(json!({
                "online": k.online(id), "net": k.presence(id).net, "lostAt": k.lost_at(id).is_some(), "wifiRefused": k.presence(id).wifi_refused,
                "locked": k.reported(id).map(|r| r.locked), "sensors": k.reported(id).and_then(|r| r.sensors), "games": k.games(id).map(|g| g.found.len()), "blocked": k.blocked(id).iter().map(|b| b.count).collect::<Vec<_>>(),
            })),
            Op::Events => self.hall(|h, _| h.events(200).map(|e| e.into_iter().map(|e| e.kind).collect::<Vec<_>>())).await,
            Op::LinkHistory => self.hall(|h, by| h.link_history(by.now, 1).map(|h| h.items)).await,
            Op::Spent => k.show_spent().await.map(|()| Value::Null),
            Op::Panic => self.hall(|_, _| -> Result<()> { panic!("проверка: действие сломалось") }).await,
        }
    }
}

fn pay_link(guest: GuestId, amount: i64) -> PayLink {
    PayLink { pay_url: format!("https://pay.example/{guest}"), amount, expires_at: None }
}

/// Открытый ключ из файла
fn key(name: &str) -> Option<PublicKey> {
    std::env::var(name).ok().and_then(|path| PublicKey::from_pem(&std::fs::read_to_string(path).unwrap()))
}

/// `link <база> <ожидание ответа, мс> <пинг, мс>`
#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let ms = |i: usize| Duration::from_millis(args[i].parse().unwrap());
    let shift = Arc::new(AtomicI64::new(0));
    // LINK_NOW — часы стоят и идут только по команде: ответы двух серверов можно сравнить до миллисекунды
    let frozen: Option<i64> = std::env::var("LINK_NOW").ok().map(|v| v.parse().unwrap());
    let clock = {
        let shift = shift.clone();
        let real = || i64::try_from(SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()).unwrap();
        Arc::new(move || frozen.unwrap_or_else(real) + shift.load(Ordering::SeqCst))
    };
    let mut hall = Hall::new(Db::open(Path::new(&args[1])).unwrap(), 300).unwrap().with_license(key("LINK_LICENSE_KEY")).unwrap();
    let tls = cert::tls(&mut hall).unwrap();
    let wake_works = Arc::new(AtomicBool::new(true));
    let network = wake_works.clone();
    let options = Options { ack: ms(2), ping: ms(3), hello: Duration::from_millis(500), shot: Duration::from_millis(400), wake: Duration::from_millis(800) };
    let kassa = Kassa::new(
        hall,
        clock,
        options,
        Some(Arc::new(move |_| {
            let n = usize::from(network.load(Ordering::SeqCst));
            Box::pin(async move { n })
        })),
    )
    .unwrap();
    // LINK_SITE — подставной сайт: обмен по просьбе, как в проверках Node.js
    let cloud = std::env::var("LINK_SITE").ok().map(|url| {
        let every = |name: &str| std::env::var(name).ok().map(|v| Duration::from_millis(v.parse().unwrap()));
        let options = SiteOptions {
            url,
            version: "0.1.0".to_owned(),
            machine: "KASSA".to_owned(),
            within: Duration::from_secs(2),
            every: every("LINK_SITE_EVERY"),
            heartbeat: every("LINK_SITE_HEARTBEAT").unwrap_or_default(),
            credit: Duration::ZERO,
            license: Duration::ZERO,
            live: std::env::var("LINK_SITE_LIVE").is_ok(),
        };
        Cloud::start(kassa.clone(), options).unwrap()
    });
    let site = cloud.clone();
    kassa.topups_by(Arc::new(move |guest, amount| {
        let site = site.clone();
        Box::pin(async move {
            match site {
                Some(site) => site.pay_link(guest, amount).await,
                None => Ok(pay_link(guest, amount)),
            }
        })
    }));
    let updates = key("LINK_RELEASE_KEY").map(|k| Arc::new(Updates::new(Path::new(&args[1]).with_extension("updates"), Some(k)).unwrap()));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let foreign = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (port, strange) = (listener.local_addr().unwrap().port(), foreign.local_addr().unwrap().port());
    let discovery = Discovery::bind(0).await.unwrap();
    let udp = discovery.port().unwrap();
    println!("{}", json!({ "port": port, "strange": strange, "udp": udp, "fingerprint": tls.fingerprint }));
    let db = std::path::PathBuf::from(&args[1]);
    let backups = Backups::new(&db, db.with_extension("copies"), 300);
    let house = House {
        port,
        fingerprint: tls.fingerprint.clone(),
        backups: Some((db, backups)),
        restart: None,
        gate: Gate::default(),
        updates,
        show: std::sync::OnceLock::new(),
    };
    let ui = std::env::var("HALL_UI").map_or_else(|_| Ui::default(), |dir| Ui::load(Path::new(&dir)).unwrap());
    let routes = front::routes(App { kassa: kassa.clone(), cloud, house: Arc::new(house) }, ui);
    tokio::spawn(front::listen(listener, tls.clone(), routes.clone(), front::is_loopback));
    // Тот же вход, но всякий адрес на нём — чужой
    tokio::spawn(front::listen(foreign, tls, routes, |_| false));
    tokio::spawn(discovery.answer(kassa.clone(), port));
    if frozen.is_none() {
        tokio::spawn(kassa.clone().keep_time());
    }

    let desk = Arc::new(Desk { kassa, shift, wake_works });
    let mut lines = BufReader::new(stdin()).lines();
    while let Some(line) = lines.next_line().await.unwrap() {
        let v: Value = serde_json::from_str(&line).unwrap();
        let (n, desk) = (v["n"].clone(), desk.clone());
        // Действия кассира идут внахлёст, как в жизни
        tokio::spawn(async move {
            let mut out = match desk.run(serde_json::from_value(v).unwrap()).await {
                Ok(v) => json!({ "ok": v }),
                Err(Error::Hall { code, message }) => json!({ "code": code, "message": message }),
                Err(e) => json!({ "broken": e.to_string() }),
            };
            out["n"] = n;
            println!("{out}");
        });
    }
}
