//! Жизнь кассы: от открытия базы до закрытия. Одна жизнь — одна своя среда tokio: кончилась — вместе со средой уходит всё, что
//! в ней начато: порт, соединения, таймеры. Поэтому перезапуск ради копии базы — просто следующая жизнь, в том же процессе.

use std::env::var;
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use tokio::net::TcpListener;
use tokio::runtime::Runtime;
use tokio::sync::Notify;
use tokio::task::{JoinSet, spawn_blocking};
use tokio::time::{MissedTickBehavior, interval};
use tracing::{error, info};

use crate::backup::{Backups, apply_pending_restore};
use crate::db::Db;
use crate::hall::Hall;
use crate::home::Home;
use crate::license::PublicKey;
use crate::net::api::{App, Gate, House};
use crate::net::discovery::{self, Discovery};
use crate::net::site::{Cloud, SITE, SiteOptions};
use crate::net::ui::Ui;
use crate::net::{Kassa, Options, cert, front};
use crate::secrets::Sealer;
use crate::updates::Updates;
use crate::{TZ, keys, now};

pub type Fallible<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// Сколько ждать начатое (копию базы), когда касса закрывается
const LAST_WORDS: Duration = Duration::from_secs(20);

enum Ended {
    Stopped,
    Restart,
}

/// Держать кассу, пока не скажут `stop`. `ready` зовётся, когда касса принимает подключения.
/// Ошибка — касса не открылась или сломалась: поднимет её тот, кто запустил
pub fn keep(home: &Home, stop: &Notify, ready: impl Fn()) -> Fallible<()> {
    loop {
        let rt = Runtime::new()?;
        let ended = rt.block_on(live(home, stop, &ready));
        rt.shutdown_timeout(LAST_WORDS);
        match ended? {
            Ended::Stopped => return Ok(()),
            Ended::Restart => info!("Перезапуск: ставим копию базы"),
        }
    }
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
            Ok(Ok(Some(b))) => info!("Копия базы: {}", b.name),
            Ok(Ok(None)) => {}
            Ok(Err(e)) => error!("[backup] копия базы не получилась: {e}"),
            Err(e) => error!("[backup] копия базы не получилась: {e}"),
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

fn site(kassa: &Kassa) -> Option<Cloud> {
    let url = var("HALL_CLOUD_URL").unwrap_or_else(|_| SITE.to_owned());
    // `off` — без сайта вовсе: проверки
    if url == "off" {
        return None;
    }
    let machine = gethostname::gethostname().to_string_lossy().chars().take(100).collect();
    let options = SiteOptions { url, version: env!("TILLO_VERSION").to_owned(), machine, ..SiteOptions::default() };
    // Адрес неверный — касса работает и без сайта
    let cloud = Cloud::start(kassa.clone(), options).inspect_err(|e| error!("[site] {e}")).ok()?;
    let site = cloud.clone();
    kassa.topups_by(Arc::new(move |guest, amount| {
        let site = site.clone();
        Box::pin(async move { site.pay_link(guest, amount).await })
    }));
    Some(cloud)
}

async fn live(home: &Home, stop: &Notify, ready: &impl Fn()) -> Fallible<Ended> {
    // Сначала порт, потом база: вторая касса, запущенная по ошибке, до базы первой не дойдёт
    let asked = port("HALL_PORT", 4780)?;
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, asked)).await.map_err(|e| format!("порт {asked} занят, касса уже запущена? {e}"))?;
    let port_now = listener.local_addr()?.port();
    std::fs::create_dir_all(home.dir())?;
    // Администратор выбрал копию — ставим её до открытия базы. Не получилось — касса всё равно открывается, на прежней
    let restored = apply_pending_restore(&home.db, &home.backups, now(), TZ).unwrap_or_else(|e| {
        error!("[backup] копия базы не поставлена, работаем на прежней: {e}");
        None
    });
    if let Some(name) = &restored {
        info!("Поставлена копия базы: {name}");
    }
    let sealer = Sealer::from_file(&home.dir().join("kassa.secret"))?;
    let mut hall = Hall::new(Db::open(&home.db)?, TZ)?.with_sealer(sealer)?.with_license(PublicKey::from_pem(keys::LICENSE))?;
    hall.started(now(), restored.is_some())?;
    let tls = cert::tls(&mut hall)?;
    let ui = var("HALL_UI").map_or_else(|_| Ui::built_in(), |dir| Ui::load(dir.as_ref()))?;

    let kassa = Kassa::new(hall, Arc::new(now), Options::default(), None)?;
    let cloud = site(&kassa);
    let updates = Arc::new(Updates::new(home.dir().join("updates"), PublicKey::from_pem(keys::RELEASE))?);
    offer_again(&kassa, updates.clone()).await;
    let restart = Arc::new(Notify::new());
    let house = House {
        port: port_now,
        fingerprint: tls.fingerprint.clone(),
        backups: Some((home.db.clone(), Backups::new(&home.db, &home.backups, TZ))),
        restart: Some(restart.clone()),
        gate: Gate::default(),
        updates: Some(updates),
        show: OnceLock::new(),
    };
    info!("Касса {}: экран — http://localhost:{port_now}, с других устройств — https://<адрес кассы>:{port_now}", env!("TILLO_VERSION"));
    info!("Отпечаток сертификата кассы: {}", tls.fingerprint);

    // Без этих трёх касса — не касса: кончился один — кончилась и она, и поднимут её целиком
    let mut vital = JoinSet::new();
    let app = App { kassa: kassa.clone(), cloud, house: Arc::new(house) };
    vital.spawn(front::listen(listener, tls, front::routes(app, ui), front::is_loopback));
    vital.spawn(kassa.clone().keep_time());
    vital.spawn(daily_backups(home.db.clone(), home.backups.clone()));
    match Discovery::bind(port("HALL_DISCOVERY_PORT", discovery::PORT)?).await {
        Ok(d) => drop(tokio::spawn(d.answer(kassa.clone(), port_now))),
        // Адрес кассы на компьютере тогда вводят вручную
        Err(e) => error!("[discovery] поиск кассы в сети недоступен: {e}"),
    }
    ready();

    let ended = tokio::select! {
        () = stop.notified() => Ok(Ended::Stopped),
        () = restart.notified() => Ok(Ended::Restart),
        gone = vital.join_next() => Err(format!("касса остановилась сама: {gone:?}").into()),
    };
    kassa.close().await;
    ended
}
