//! Касса на Rust — один файл: сервер зала, экран кассира, служба Windows, её установка и показ. В клубах пока работает касса на
//! Node.js.

use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use tillo_hall_core::errors::why;
use tillo_hall_core::home::Home;
use tillo_hall_core::life::{self, Fallible};
use tillo_hall_core::{journal, show};
use tokio::sync::Notify;

const HELP: &str = "Касса Tillo
  без команды            касса в этом окне; HALL_DB, HALL_BACKUP_DIR, HALL_PORT, HALL_DISCOVERY_PORT, HALL_CLOUD_URL (off — без сайта), HALL_UI
  --demo                 показ: живой зал с придуманными гостями, настоящую кассу не трогает
Windows, от имени администратора:
  install [--backups <папка>]   поставить службу и запустить кассу
  stop                   остановить кассу перед обновлением
  remove                 убрать службу; база и копии остаются
  service                так кассу запускает сама Windows
У любой команды: --home <папка> — где база, копии и журнал";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Command {
    Console,
    Demo,
    Service,
    Install,
    Stop,
    Remove,
}

#[derive(Debug, PartialEq, Eq)]
struct Args {
    command: Command,
    home: Option<PathBuf>,
    backups: Option<PathBuf>,
}

/// `None` — такого не знаем: лучше показать подсказку, чем запустить не то
fn parse(args: impl IntoIterator<Item = String>) -> Option<Args> {
    let mut out = Args { command: Command::Console, home: None, backups: None };
    let mut args = args.into_iter();
    while let Some(a) = args.next() {
        let command = match a.as_str() {
            "--home" => {
                out.home = Some(args.next()?.into());
                continue;
            }
            "--backups" => {
                out.backups = args.next().filter(|d| !d.trim().is_empty()).map(PathBuf::from);
                continue;
            }
            "--demo" => Command::Demo,
            "service" => Command::Service,
            "install" => Command::Install,
            "stop" => Command::Stop,
            "remove" => Command::Remove,
            _ => return None,
        };
        if out.command != Command::Console {
            return None;
        }
        out.command = command;
    }
    Some(out)
}

/// Касса в окне: закрывается по Ctrl+C
fn console(home: &Home) -> Fallible<()> {
    let _log = journal::start(home.logs.as_deref());
    let stop = Arc::new(Notify::new());
    let asked = stop.clone();
    // Ждать Ctrl+C отдельным потоком: у каждой жизни кассы своя среда, а окно одно
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build();
        if rt.is_ok_and(|rt| rt.block_on(tokio::signal::ctrl_c()).is_ok()) {
            asked.notify_one();
        }
    });
    // Окна может и не быть — причина должна остаться в журнале
    life::keep(home, &stop, || {}).inspect_err(|e| {
        if home.logs.is_some() {
            tracing::error!("{}", why(e.as_ref()));
        }
    })
}

fn run(args: Args) -> Fallible<()> {
    match args.command {
        Command::Console => console(&args.home.map_or_else(Home::from_env, |dir| Home::installed(&dir))?),
        Command::Demo => show::run(),
        command => system(command, args.home, args.backups),
    }
}

#[cfg(windows)]
fn system(command: Command, home: Option<PathBuf>, backups: Option<PathBuf>) -> Fallible<()> {
    use tillo_hall_core::service;
    let home = home.unwrap_or_else(service::usual_home);
    match command {
        Command::Service => service::run(&home),
        Command::Install => service::install(&home, backups.as_deref()),
        Command::Stop => service::stop(),
        Command::Remove => service::remove(),
        Command::Console | Command::Demo => Ok(()),
    }
}

#[cfg(not(windows))]
fn system(command: Command, _: Option<PathBuf>, _: Option<PathBuf>) -> Fallible<()> {
    Err(format!("{command:?}: служба есть только в Windows").into())
}

fn main() -> ExitCode {
    let Some(args) = parse(std::env::args().skip(1)) else {
        println!("{HELP}");
        return ExitCode::from(2);
    };
    match run(args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{}", why(e.as_ref()));
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(line: &str) -> Option<Args> {
        parse(line.split(' ').filter(|s| !s.is_empty()).map(str::to_owned))
    }

    #[test]
    fn commands() {
        assert_eq!(of(""), Some(Args { command: Command::Console, home: None, backups: None }));
        assert_eq!(of("--demo").map(|a| a.command), Some(Command::Demo));
        assert_eq!(
            of("install --home C:\\K --backups D:\\"),
            Some(Args { command: Command::Install, home: Some("C:\\K".into()), backups: Some("D:\\".into()) })
        );
        // Прежний ключ сторожа и опечатки кассу не запускают
        for bad in ["--watch", "instal", "install remove", "--home"] {
            assert_eq!(of(bad), None, "{bad}");
        }
        // Папку копий не выбрали: установщик передаёт пустую строку
        assert_eq!(parse(["install", "--backups", ""].map(str::to_owned)).map(|a| a.backups), Some(None));
    }
}
