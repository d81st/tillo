//! Касса на Rust, пока для проверок: в клубах работает сервер на Node.js. Нет службы Windows и
//! установщика (часть 8). Настройки — те же переменные, что у нынешней: `HALL_DB`,
//! `HALL_BACKUP_DIR`, `HALL_PORT`, `HALL_DISCOVERY_PORT`, `HALL_CLOUD_URL`, и `HALL_UI` — папка собранного экрана.

use std::env::var;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tillo_hall_core::backup::{Backups, apply_pending_restore};
use tillo_hall_core::db::Db;
use tillo_hall_core::hall::Hall;
use tillo_hall_core::keys;
use tillo_hall_core::license::PublicKey;
use tillo_hall_core::net::api::{App, Gate, House};
use tillo_hall_core::net::discovery::{self, Discovery};
use tillo_hall_core::net::site::{Cloud, SITE, SiteOptions};
use tillo_hall_core::net::ui::Ui;
use tillo_hall_core::net::{Kassa, Options, cert, front};
use tillo_hall_core::secrets::Sealer;
use tillo_hall_core::updates::Updates;
use tokio::net::TcpListener;
use tokio::signal::ctrl_c;
use tokio::sync::Notify;
use tokio::task::spawn_blocking;
use tokio::time::{MissedTickBehavior, interval};

type Fallible<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// Ташкент: +5 часов
const TZ: i64 = 300;

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).ok().and_then(|d| i64::try_from(d.as_millis()).ok()).unwrap_or(0)
}

fn port(name: &str, usual: u16) -> Fallible<u16> {
    Ok(var(name).map_or(Ok(usual), |v| v.parse())?)
}

/// Копия раз в день: при запуске и потом раз в час смотрим, была ли сегодня. Своим соединением — касса в это время продаёт
async fn daily_backups(db: PathBuf, dir: PathBuf) {
    let mut hour = interval(Duration::from_secs(3600));
    hour.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        hour.tick().await;
        let (db, dir) = (db.clone(), dir.clone());
        let made = spawn_blocking(move || Backups::new(&db, dir, TZ).ensure_daily(&Db::open(&db)?, now())).await;
        match made {
            Ok(Ok(Some(b))) => println!("Копия базы: {}", b.name),
            Ok(Ok(None)) => {}
            Ok(Err(e)) => eprintln!("[backup] копия базы не получилась: {e}"),
            Err(e) => eprintln!("[backup] копия базы не получилась: {e}"),
        }
    }
}

/// Раздача, начатая до перезапуска, продолжается — если выпуск по-прежнему цел
async fn offer_again(kassa: &Kassa, updates: Arc<Updates>) {
    let Ok(Some(r)) = kassa.hall.ask(|h, _| h.rollout()).await else { return };
    let found = spawn_blocking(move || updates.get(&r.version).map(|u| u.map(|u| u.offer(r.auto)))).await;
    if let Ok(Ok(Some(offer))) = found {
        drop(kassa.hall.ask(move |h, _| h.offer_update(Some(offer))).await);
    }
}

#[tokio::main]
async fn main() -> Fallible<()> {
    let db_path = std::path::absolute(var("HALL_DB").unwrap_or_else(|_| "hall.db".to_owned()))?;
    let home = db_path.parent().unwrap_or(Path::new(".")).to_owned();
    let backup_dir = var("HALL_BACKUP_DIR").map_or_else(|_| home.join("backups"), PathBuf::from);
    std::fs::create_dir_all(&home)?;
    // Администратор выбрал копию — ставим её до открытия базы. Не получилось — касса всё равно открывается, на прежней
    let restored = apply_pending_restore(&db_path, &backup_dir, now(), TZ).unwrap_or_else(|e| {
        eprintln!("[backup] копия базы не поставлена, работаем на прежней: {e}");
        None
    });
    let sealer = Sealer::from_file(&home.join("kassa.secret"))?;
    let mut hall = Hall::new(Db::open(&db_path)?, TZ)?.with_sealer(sealer)?.with_license(PublicKey::from_pem(keys::LICENSE))?;
    hall.started(now(), restored.is_some())?;
    let tls = cert::tls(&mut hall)?;

    let ui = match var("HALL_UI") {
        Ok(dir) => Ui::load(Path::new(&dir))?,
        Err(_) => Ui::default(),
    };
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port("HALL_PORT", 4780)?)).await?;
    let port_now = listener.local_addr()?.port();
    let kassa = Kassa::new(hall, Arc::new(now), Options::default(), None)?;
    // Нет сайта или адрес неверный — касса работает и без него
    let machine = gethostname::gethostname().to_string_lossy().chars().take(100).collect();
    let url = var("HALL_CLOUD_URL").unwrap_or_else(|_| SITE.to_owned());
    // `off` — без сайта вовсе: показ и проверки
    let cloud = if url == "off" {
        None
    } else {
        let options = SiteOptions { url, version: env!("CARGO_PKG_VERSION").to_owned(), machine, ..SiteOptions::default() };
        Cloud::start(kassa.clone(), options).inspect_err(|e| eprintln!("[site] {e}")).ok()
    };
    if let Some(cloud) = cloud.clone() {
        kassa.topups_by(Arc::new(move |guest, amount| {
            let cloud = cloud.clone();
            Box::pin(async move { cloud.pay_link(guest, amount).await })
        }));
    }
    let updates = Arc::new(Updates::new(home.join("updates"), PublicKey::from_pem(keys::RELEASE))?);
    offer_again(&kassa, updates.clone()).await;
    let restart = Arc::new(Notify::new());
    let house = House {
        port: port_now,
        fingerprint: tls.fingerprint.clone(),
        backups: Some((db_path.clone(), Backups::new(&db_path, &backup_dir, TZ))),
        restart: Some(restart.clone()),
        gate: Gate::default(),
        updates: Some(updates),
    };
    println!("Касса: экран — http://localhost:{port_now}, с других устройств — https://<адрес кассы>:{port_now}");
    println!("Отпечаток сертификата кассы: {}", tls.fingerprint);

    let app = App { kassa: kassa.clone(), cloud, house: Arc::new(house) };
    tokio::spawn(front::listen(listener, tls, front::routes(app, ui), front::is_loopback));
    tokio::spawn(kassa.clone().keep_time());
    tokio::spawn(daily_backups(db_path, backup_dir));
    match Discovery::bind(port("HALL_DISCOVERY_PORT", discovery::PORT)?).await {
        Ok(d) => drop(tokio::spawn(d.answer(kassa.clone(), port_now))),
        // Адрес кассы на компьютере тогда вводят вручную
        Err(e) => eprintln!("[discovery] поиск кассы в сети недоступен: {e}"),
    }

    // Перезапуск ради копии — обычное закрытие: сторож поднимет кассу уже с ней
    tokio::select! {
        r = ctrl_c() => r?,
        () = restart.notified() => {}
    }
    kassa.close().await;
    Ok(())
}
