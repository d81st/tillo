//! Показ кассы владельцу клуба (`TilloKassa.exe --demo`): живой зал с придуманными гостями. Настоящую кассу на том же компьютере
//! не трогает: свой порт, своя база во временной папке, без сайта и без ответа игровым компьютерам. Закрыли окно — зал исчез.

mod fill;
mod sim;

use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::{MissedTickBehavior, interval, sleep, timeout};

use crate::backup::Backups;
use crate::db::Db;
use crate::errors::Result;
use crate::hall::{Buy, Hall, Payment, PcStatus};
use crate::life::Fallible;
use crate::net::api::{App, Gate, House, ShowLogin};
use crate::net::ui::Ui;
use crate::net::{Kassa, NewSession, Options, cert, front};
use crate::protocol::NetKind;
use crate::{TZ, journal, now};
use sim::SimPc;

/// Свой порт: настоящая касса может работать на этом же компьютере
const PORT: u16 = 4790;

pub const LOGINS: [ShowLogin; 2] = [
    ShowLogin { title: "Войти кассиром", login: "kassir", password: "kassir-123" },
    ShowLogin { title: "Войти администратором", login: "admin", password: "admin-123" },
];

pub struct Show {
    pub kassa: Kassa,
    pub address: SocketAddr,
    dir: PathBuf,
}

impl Show {
    /// Открыть зал. Папка `dir` — временная: прежнее содержимое стирается
    pub async fn start(listener: TcpListener, dir: PathBuf) -> Fallible<Self> {
        let address = listener.local_addr()?;
        if dir.exists() {
            std::fs::remove_dir_all(&dir)?;
        }
        std::fs::create_dir_all(&dir)?;
        let db = dir.join("hall.db");
        let mut hall = Hall::new(Db::open(&db)?, TZ)?;
        let seats = fill::fill(&mut hall, now())?;
        let tls = cert::tls(&mut hall)?;
        let kassa = Kassa::new(hall, Arc::new(now), Options::default(), None)?;
        let house = House {
            port: address.port(),
            fingerprint: tls.fingerprint.clone(),
            backups: Some((db.clone(), Backups::new(&db, dir.join("backups"), TZ))),
            restart: None,
            gate: Gate::default(),
            updates: None,
            show: OnceLock::new(),
        };
        let house = Arc::new(house);
        let app = App { kassa: kassa.clone(), cloud: None, house: house.clone() };
        tokio::spawn(front::listen(listener, tls, front::routes(app, Ui::built_in()?), front::is_loopback));
        for seat in seats {
            // 30-й подключился по Wi-Fi — касса таких не принимает; 28-й уже выключили
            let net = if seat.number == 30 { NetKind::Wifi } else { NetKind::Cable };
            if let Some(pc) = SimPc::connect(address.port(), seat.key, format!("SIM-{}", seat.number), net, Some(fill::sensors(seat.number))).await?
                && seat.number != 28
            {
                tokio::spawn(pc.work());
            }
        }
        // По этой метке второй щелчок по ярлыку и проверка на Windows узнают, что показ готов
        let _ = house.show.set(&LOGINS);
        tokio::spawn(kassa.clone().keep_time());
        tokio::spawn(newcomers(kassa.clone()));
        Ok(Self { kassa, address, dir })
    }

    pub async fn stop(self) {
        self.kassa.close().await;
        drop(std::fs::remove_dir_all(&self.dir));
    }
}

/// Показ идёт час-два: зал не должен опустеть
async fn newcomers(kassa: Kassa) {
    let mut often = interval(Duration::from_secs(45));
    often.set_missed_tick_behavior(MissedTickBehavior::Delay);
    often.tick().await;
    loop {
        often.tick().await;
        // Не сел — сядет следующий
        drop(newcomer(&kassa).await);
    }
}

/// Новый гость. Свободных мест всегда остаётся с запасом — их займёт тот, кто показывает
async fn newcomer(kassa: &Kassa) -> Result<()> {
    let link = kassa.clone();
    let chosen = kassa.hall.ask(move |h, now| {
        let map = h.map(now, |id| link.presence(id))?;
        if h.current_shift()?.is_none() || map.iter().filter(|p| p.session.is_some()).count() >= 17 {
            return Ok(None);
        }
        // Случайность показу не важна — хватает часов
        let luck = usize::try_from(now / 1000).unwrap_or(0);
        let free: Vec<_> = map.into_iter().skip(14).filter(|p| p.status == PcStatus::Free && p.next_booking.is_none()).collect();
        let Some(pc) = free.get(luck % free.len().max(1)) else { return Ok(None) };
        let buy = Buy::Time { minutes: [60, 120, 60, 180][luck / 7 % 4] };
        let sum = h.quote(&pc.zone, None, buy, now)?.amount;
        let payment = if luck.is_multiple_of(5) { Payment { card: sum, ..Payment::default() } } else { Payment { cash: sum, ..Payment::default() } };
        let guest_name = ["Жасур", "Ислом", "Лола", "Санжар", ""][luck / 3 % 5].to_owned();
        Ok(Some(NewSession { pc_id: pc.id, guest_name, guest_id: None, booking_id: None, ignore_booking: false, buy: Some(buy), payment }))
    });
    if let Some(session) = chosen.await? {
        kassa.start("Дильшод".to_owned(), session).await?;
    }
    Ok(())
}

/* ============================== Запуск ярлыком ============================== */

/// Идёт ли уже показ на этом порту. Спрашиваем сами, без HTTP-клиента: он пошёл бы через прокси, настроенный в системе
async fn is_show(port: u16) -> bool {
    let ask = async {
        let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await?;
        s.write_all(b"GET /api/status HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").await?;
        let mut answer = String::new();
        s.take(64 * 1024).read_to_string(&mut answer).await?;
        std::io::Result::Ok(answer.contains("\"demo\":{"))
    };
    matches!(timeout(Duration::from_secs(3), ask).await, Ok(Ok(true)))
}

/// Экран показа — отдельным окном Edge; Edge нет — браузером по умолчанию. `HALL_NO_OPEN` — не открывать (проверки)
fn open_screen(url: &str) {
    if !cfg!(windows) || std::env::var_os("HALL_NO_OPEN").is_some() {
        return;
    }
    let edge = ["ProgramFiles(x86)", "ProgramFiles"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|d| Path::new(&d).join(r"Microsoft\Edge\Application\msedge.exe"))
        .find(|p| p.exists());
    let opened = match edge {
        Some(edge) => std::process::Command::new(edge).args([&format!("--app={url}"), "--window-size=1440,900"]).spawn(),
        None => std::process::Command::new("explorer.exe").arg(url).spawn(),
    };
    if opened.is_err() {
        println!("Откройте в браузере: {url}");
    }
}

#[tokio::main]
pub async fn run() -> Fallible<()> {
    let _log = journal::start(None);
    let port = std::env::var("HALL_PORT").map_or(Ok(PORT), |v| v.parse())?;
    let url = format!("http://127.0.0.1:{port}");
    println!("Касса Tillo — показ. Готовим зал: 40 компьютеров, гости, бар и брони придуманы.");
    let Ok(listener) = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await else {
        // Ярлык нажали второй раз: показ уже идёт (или ещё заполняется — подождём) — просто открываем его экран
        for _ in 0..15 {
            if is_show(port).await {
                open_screen(&url);
                return Ok(());
            }
            sleep(Duration::from_secs(1)).await;
        }
        return Err(format!("Порт {port} занят другой программой — показ не запустился.").into());
    };
    let show = Show::start(listener, std::env::temp_dir().join(format!("tillo-show-{port}"))).await?;
    println!("Готово: {url}\nВойти можно кнопкой на экране. Не закрывайте это окно, пока идёт показ: закроете — зал исчезнет.");
    open_screen(&url);
    tokio::signal::ctrl_c().await?;
    show.stop().await;
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::hall::Presence;
    use serde_json::{Value, json};

    async fn get(url: &str, token: &str) -> Value {
        reqwest::Client::new().get(url).bearer_auth(token).send().await.unwrap().json().await.unwrap()
    }

    /// Владельцу клуба показывают живую кассу: пустых разделов в ней быть не должно, а деньги — сходиться
    #[tokio::test(flavor = "multi_thread")]
    async fn hall_is_alive() {
        #[expect(deprecated, reason = "как в cert.rs")]
        let _ = tokio_rustls::rustls::crypto::ring::default_provider().install_default();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let show = Show::start(listener, std::env::temp_dir().join(format!("tillo-show-{}", std::process::id()))).await.unwrap();
        let api = format!("http://{}/api", show.address);
        assert!(is_show(show.address.port()).await);
        let about = get(&format!("{api}/status"), "").await;
        let mut token = String::new();
        for l in about["demo"]["logins"].as_array().unwrap() {
            let who = json!({ "login": l["login"], "password": l["password"] });
            let entered: Value = reqwest::Client::new().post(format!("{api}/login")).json(&who).send().await.unwrap().json().await.unwrap();
            entered["token"].as_str().unwrap().clone_into(&mut token);
        }
        let hall = get(&format!("{api}/hall"), &token).await;
        assert_eq!((&hall["demo"], &hall["cloud"]), (&json!(true), &Value::Null));
        let pcs = hall["pcs"].as_array().unwrap();
        let count = |f: &dyn Fn(&Value) -> bool| pcs.iter().filter(|p| f(p)).count();
        assert_eq!(pcs.len(), 40);
        assert_eq!(count(&|p| p["online"] == json!(true)), 37, "не подключены: без программы, выключенный и по Wi-Fi");
        assert_eq!(count(&|p| p["wifiRefused"] == json!(true)), 1);
        assert!(count(&|p| !p["session"].is_null()) >= 15);
        assert!(count(&|p| p["status"] == json!("free")) >= 8);
        assert!(count(&|p| p["status"] == json!("paused")) == 1);
        let shift = &hall["shift"];
        assert_eq!(shift["bar"]["count"], json!(3));
        assert_eq!(shift["cashExpected"].as_i64().unwrap(), shift["cashStart"].as_i64().unwrap() + shift["cash"]["net"].as_i64().unwrap());

        let now = now();
        let (past, booked, products, breaks) = show
            .kassa
            .hall
            .ask(move |h, _| Ok((h.last_shifts(10)?, h.bookings(now, now + 48 * 3_600_000)?.len(), h.products()?.len(), h.link_history(now, 7)?.items)))
            .await
            .unwrap();
        let past: Vec<_> = past.iter().filter(|s| s.discrepancy.is_some()).collect();
        assert_eq!(past.iter().map(|s| (s.discrepancy, s.collected)).collect::<Vec<_>>(), [(Some(0), 200_000), (Some(-12_000), 0)]);
        assert!(past.iter().all(|s| s.cash.net > 0));
        assert!(booked >= 9 && products >= 8 && breaks.len() >= 7, "{booked} {products} {}", breaks.len());

        // Новый гость садится по-настоящему: компьютер подтвердил, деньги в смене. Семнадцать уже много
        let busy =
            || async { show.kassa.hall.ask(|h, now| Ok(h.map(now, |_| Presence::default())?.iter().filter(|p| p.session.is_some()).count())).await.unwrap() };
        let before = busy().await;
        for _ in 0..4 {
            newcomer(&show.kassa).await.unwrap();
        }
        assert_eq!(busy().await, before.max(17));
        let dir = show.dir.clone();
        show.stop().await;
        assert!(!dir.exists());
    }
}
