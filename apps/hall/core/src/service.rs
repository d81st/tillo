//! Касса — служба Windows: включается вместе с компьютером, до входа в Windows, и поднимается сама, если упала. Ставит и убирает
//! её сама касса (`install`, `remove`), без сценариев PowerShell: им мешают антивирусы и запреты.
//!
//! Работает служба не от имени системы, а под своей учётной записью `NT SERVICE\TilloKassa`: порт кассы видят гости в сети
//! клуба, и если в кассе найдётся дыра, компьютер целиком через неё не достанется. Записывать она может только в свою папку и в
//! папку копий.

use std::ffi::{OsStr, OsString};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, OnceLock};
use std::thread::sleep;
use std::time::{Duration, Instant};

use tokio::sync::Notify;
use tracing::{error, info, warn};
use windows_service::service::{
    Service, ServiceAccess, ServiceAction, ServiceActionType, ServiceControl, ServiceControlAccept, ServiceErrorControl, ServiceExitCode,
    ServiceFailureActions, ServiceFailureResetPeriod, ServiceInfo, ServiceStartType, ServiceState, ServiceStatus, ServiceType,
};
use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};
use windows_service::{Error, define_windows_service, service_dispatcher};

use crate::errors::why;
use crate::home::{self, Home};
use crate::journal;
use crate::life::{self, Fallible};

const NAME: &str = "TilloKassa";
const TITLE: &str = "Касса Tillo";
const ABOUT: &str = "Сервер зала ПК-клуба: игровые компьютеры, деньги смены и экран кассира. Выключите — компьютеры зала не откроются.";
const ACCOUNT: &str = r"NT SERVICE\TilloKassa";
/// Прежняя касса (на Node.js): задача планировщика и её правило брандмауэра
const OLD_NAME: &str = "Tillo Kassa";
const EXE: &str = "TilloKassa.exe";

/// Службы нет
const NOT_INSTALLED: i32 = 1060;
/// Служба ещё не работает
const NOT_ACTIVE: i32 = 1062;
/// Учётной записи службы не дали войти: так бывает там, где права раздаёт администратор сети
const LOGON_FAILED: i32 = 1069;
/// Службу убрали, но у неё ещё открыто окно «Службы»
const BEING_DELETED: i32 = 1072;

pub fn usual_home() -> PathBuf {
    std::env::var_os("ProgramData").map_or_else(|| PathBuf::from(r"C:\ProgramData"), PathBuf::from).join(r"Tillo\Kassa")
}

/* ============================== Работа ============================== */

static HOME: OnceLock<PathBuf> = OnceLock::new();

define_windows_service!(entry, serve);

/// Так кассу запускает Windows
pub fn run(home: &Path) -> Fallible<()> {
    let _log = journal::start(Home::installed(home)?.logs.as_deref());
    drop(HOME.set(home.to_owned()));
    Ok(service_dispatcher::start(NAME, entry).inspect_err(|e| error!("служба не запустилась: {}", why(e)))?)
}

fn serve(_: Vec<OsString>) {
    if let Err(e) = work() {
        error!("{}", why(e.as_ref()));
    }
}

fn work() -> Fallible<()> {
    let stop = Arc::new(Notify::new());
    let asked = stop.clone();
    let handle = service_control_handler::register(NAME, move |c| match c {
        ServiceControl::Stop | ServiceControl::Shutdown => {
            asked.notify_one();
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    })?;
    let say = |state, exit| {
        let accept = if state == ServiceState::Running { ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN } else { ServiceControlAccept::empty() };
        // Переход базы на новую версию может занять время — предупреждаем Windows, чтобы ждала
        let wait_hint = if state == ServiceState::StartPending { Duration::from_secs(120) } else { Duration::ZERO };
        let status = ServiceStatus {
            service_type: ServiceType::OWN_PROCESS,
            current_state: state,
            controls_accepted: accept,
            exit_code: exit,
            checkpoint: 0,
            wait_hint,
            process_id: None,
        };
        handle.set_service_status(status)
    };
    say(ServiceState::StartPending, ServiceExitCode::NO_ERROR)?;
    let home = HOME.get().cloned().unwrap_or_else(usual_home);
    let ready = || {
        if let Err(e) = say(ServiceState::Running, ServiceExitCode::NO_ERROR) {
            error!("Windows не узнала, что касса работает: {}", why(&e));
        }
    };
    let done = Home::installed(&home).map_err(Into::into).and_then(|home| life::keep(&home, &stop, ready));
    // Журнал — раньше ответа: услышав «остановлена», Windows вправе закрыть процесс, и причина поломки пропала бы
    match &done {
        Ok(()) => info!("Касса остановлена"),
        Err(e) => error!("{}", why(e.as_ref())),
    }
    // Не просто остановилась, а сломалась — Windows поднимет её снова (см. `keep_alive`)
    Ok(say(ServiceState::Stopped, if done.is_ok() { ServiceExitCode::NO_ERROR } else { ServiceExitCode::ServiceSpecific(1) })?)
}

/* ============================== Установка ============================== */

/// Программа Windows без окна
fn tool<A: AsRef<OsStr>>(name: &str, args: &[A]) -> bool {
    const NO_WINDOW: u32 = 0x0800_0000;
    let path = std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from).join("System32").join(name);
    let done = Command::new(path).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(NO_WINDOW).status();
    done.is_ok_and(|s| s.success())
}

/// То же, но итог — в журнал. Неудача установку не останавливает: без этого касса обычно работает
fn wanted<A: AsRef<OsStr>>(what: &str, name: &str, args: &[A]) {
    if tool(name, args) {
        info!("{what} — готово");
    } else {
        warn!("{what} — не получилось");
    }
}

/// Папка и что с ней сделать
fn on(path: &Path, args: &[&str]) -> Vec<OsString> {
    std::iter::once(path.into()).chain(args.iter().map(OsString::from)).collect()
}

fn code(e: &Error) -> Option<i32> {
    match e {
        Error::Winapi(e) => e.raw_os_error(),
        _ => None,
    }
}

fn manager(access: ServiceManagerAccess) -> Fallible<ServiceManager> {
    Ok(ServiceManager::local_computer(None::<&str>, access).map_err(|e| format!("нет доступа к службам Windows, нужен администратор: {}", why(&e)))?)
}

fn wait_for(service: &Service, state: ServiceState, long: Duration) -> Fallible<bool> {
    let from = Instant::now();
    loop {
        let now = service.query_status()?.current_state;
        if now == state {
            return Ok(true);
        }
        // Уже не запустится: закрылась сама
        if state == ServiceState::Running && now == ServiceState::Stopped && from.elapsed() > Duration::from_secs(1) {
            return Ok(false);
        }
        if from.elapsed() > long {
            return Ok(false);
        }
        sleep(Duration::from_millis(200));
    }
}

/// Остановить кассу — эту или прежнюю: файлы программы освобождаются
pub fn stop() -> Fallible<()> {
    match manager(ServiceManagerAccess::CONNECT)?.open_service(NAME, ServiceAccess::QUERY_STATUS | ServiceAccess::STOP) {
        Ok(service) => {
            match service.stop() {
                Err(e) if code(&e) == Some(NOT_ACTIVE) => {}
                other => _ = other?,
            }
            wait_for(&service, ServiceState::Stopped, Duration::from_secs(40))?;
        }
        Err(e) if code(&e) == Some(NOT_INSTALLED) => {}
        Err(e) => return Err(e.into()),
    }
    tool("schtasks.exe", &["/End", "/TN", OLD_NAME]);
    // Прежняя касса и её сторож, открытый показ. Себя не трогаем
    let not_me = format!("PID ne {}", std::process::id());
    tool("taskkill.exe", &["/F", "/IM", EXE, "/FI", &not_me]);
    Ok(())
}

fn info_for(exe: PathBuf, home: &Path, account: Option<&str>) -> ServiceInfo {
    ServiceInfo {
        name: NAME.into(),
        display_name: TITLE.into(),
        service_type: ServiceType::OWN_PROCESS,
        start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal,
        executable_path: exe,
        launch_arguments: vec!["service".into(), "--home".into(), home.into()],
        dependencies: vec![],
        account_name: Some(account.unwrap_or("LocalSystem").into()),
        account_password: None,
    }
}

fn register(manager: &ServiceManager, info: &ServiceInfo) -> Fallible<Service> {
    let access = ServiceAccess::QUERY_STATUS | ServiceAccess::QUERY_CONFIG | ServiceAccess::CHANGE_CONFIG | ServiceAccess::START | ServiceAccess::STOP;
    let from = Instant::now();
    loop {
        match manager.open_service(NAME, access) {
            Ok(service) => {
                service.change_config(info)?;
                return Ok(service);
            }
            Err(e) if code(&e) == Some(NOT_INSTALLED) => {}
            Err(e) => return Err(e.into()),
        }
        match manager.create_service(info, access) {
            Err(e) if code(&e) == Some(BEING_DELETED) && from.elapsed() < Duration::from_secs(20) => sleep(Duration::from_millis(500)),
            other => return Ok(other?),
        }
    }
}

/// Упала — снова через 2 секунды, потом через 10, дальше каждую минуту: диск или сеть могут вернуться
fn keep_alive(service: &Service) -> windows_service::Result<()> {
    let again = |sec| ServiceAction { action_type: ServiceActionType::Restart, delay: Duration::from_secs(sec) };
    service.update_failure_actions(ServiceFailureActions {
        reset_period: ServiceFailureResetPeriod::After(Duration::from_secs(3600)),
        reboot_msg: None,
        command: None,
        actions: Some(vec![again(2), again(10), again(60)]),
    })?;
    service.set_failure_actions_on_non_crash_failures(true)
}

/// Кому открыты база и копии. Гость или кассир под обычной учётной записью базу не прочтёт и не подменит
fn close_folder(home: &Path, backups: &Path) {
    let service = format!("{ACCOUNT}:(OI)(CI)M");
    // Номера вместо имён: в русской Windows «Администраторы» зовутся по-русски
    let close = on(home, &["/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F", &service, "/C", "/Q"]);
    wanted("Папка кассы закрыта от посторонних", "icacls.exe", &close);
    // Что лежало в ней от прежней кассы — с теми же правами
    tool("icacls.exe", &on(&home.join("*"), &["/reset", "/T", "/C", "/Q"]));
    if !backups.starts_with(home) {
        // На флешке без прав доступа (FAT) это не выйдет — и не нужно
        wanted("Папка копий открыта для кассы", "icacls.exe", &on(backups, &["/grant", &service, "/C", "/Q"]));
    }
}

/// Компьютеры зала подключаются к кассе и ищут её в сети. Роутер сменили — Windows считает сеть «общедоступной»: в ней кассу
/// видят только свои, из той же сети, и настраивать ничего не нужно
fn open_firewall(exe: &Path) {
    tool("netsh.exe", &["advfirewall", "firewall", "delete", "rule", &format!("name={OLD_NAME}")]);
    let (name, program) = (format!("name={OLD_NAME}"), format!("program={}", exe.display()));
    for (profile, from) in [("profile=private,domain", "remoteip=any"), ("profile=public", "remoteip=localsubnet")] {
        wanted("Брандмауэр", "netsh.exe", &["advfirewall", "firewall", "add", "rule", &name, "dir=in", "action=allow", "enable=yes", &program, profile, from]);
    }
}

/// Поставить или обновить: служба, права, брандмауэр, часы, запуск. База и копии не трогаются
pub fn install(home: &Path, backups: Option<&Path>) -> Fallible<()> {
    std::fs::create_dir_all(home)?;
    home::choose_backups(home, backups)?;
    let place = Home::installed(home)?;
    let _log = journal::start(place.logs.as_deref());
    install_logged(home, &place).inspect_err(|e| error!("установка: {}", why(e.as_ref())))
}

fn install_logged(home: &Path, place: &Home) -> Fallible<()> {
    let exe = std::env::current_exe()?;
    info!("Установка кассы {}: {}, данные — {}, копии — {}", env!("TILLO_VERSION"), exe.display(), home.display(), place.backups.display());
    if let Err(e) = std::fs::create_dir_all(&place.backups) {
        warn!("папка копий недоступна: {e}");
    }
    stop()?;
    let manager = manager(ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE)?;
    let service = register(&manager, &info_for(exe.clone(), home, Some(ACCOUNT)))?;
    service.set_description(ABOUT)?;
    if let Err(e) = keep_alive(&service) {
        warn!("Windows не будет поднимать кассу после сбоя: {}", why(&e));
    }
    close_folder(home, &place.backups);
    open_firewall(&exe);
    // Время сессий считается по часам этого компьютера, а сайт не принимает сессии «из будущего»
    if tool("sc.exe", &["config", "w32time", "start=", "auto"]) {
        tool("sc.exe", &["start", "w32time"]);
        tool("w32tm.exe", &["/resync", "/nowait"]);
    }
    // Прежняя касса больше не запускается сама
    tool("schtasks.exe", &["/Delete", "/F", "/TN", OLD_NAME]);

    match service.start::<&OsStr>(&[]) {
        Err(e) if code(&e) == Some(LOGON_FAILED) => {
            warn!("Windows не пускает учётную запись {ACCOUNT} — касса работает от имени системы");
            service.change_config(&info_for(exe, home, None))?;
            service.start::<&OsStr>(&[])?;
        }
        other => other?,
    }
    if !wait_for(&service, ServiceState::Running, Duration::from_secs(120))? {
        return Err(format!("касса не запустилась; причина — в журнале, папка {}", home.join("logs").display()).into());
    }
    info!("Касса работает");
    Ok(())
}

/// Убрать службу и правило брандмауэра. База, копии и журнал остаются
pub fn remove() -> Fallible<()> {
    stop()?;
    match manager(ServiceManagerAccess::CONNECT)?.open_service(NAME, ServiceAccess::DELETE) {
        Ok(service) => service.delete()?,
        Err(e) if code(&e) == Some(NOT_INSTALLED) => {}
        Err(e) => return Err(e.into()),
    }
    tool("netsh.exe", &["advfirewall", "firewall", "delete", "rule", &format!("name={OLD_NAME}")]);
    Ok(())
}
