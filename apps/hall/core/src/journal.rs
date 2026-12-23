//! Журнал кассы: файл на каждый день, две недели. Пишет его отдельный поток — медленный диск кассу не держит. Файл меняется в
//! полночь по Гринвичу, а в Ташкенте это пять утра: клуб закрыт, и вечер целиком лежит в одном файле.

use std::fmt;
use std::panic;
use std::path::Path;

use tracing_appender::non_blocking::WorkerGuard;
use tracing_appender::rolling::{RollingFileAppender, Rotation};
use tracing_subscriber::fmt::format::Writer;
use tracing_subscriber::fmt::time::FormatTime;

use crate::time::clock;
use crate::{TZ, now};

const DAYS: usize = 14;

/// Время клуба: по нему человек и ищет, что случилось вечером
struct ClubTime;

impl FormatTime for ClubTime {
    fn format_time(&self, w: &mut Writer<'_>) -> fmt::Result {
        w.write_str(&clock(now(), TZ))
    }
}

/// Начать журнал: в папку или в окно консоли. Записи доходят до диска, пока жив вернувшийся сторож
pub fn start(dir: Option<&Path>) -> Option<WorkerGuard> {
    let format = tracing_subscriber::fmt().with_timer(ClubTime).with_target(false).with_ansi(false);
    // Нет папки — журнал создаст её сам, но сначала пожалуется в окно
    if let Some(dir) = dir {
        drop(std::fs::create_dir_all(dir));
    }
    let file =
        dir.map(|dir| RollingFileAppender::builder().rotation(Rotation::DAILY).max_log_files(DAYS).filename_prefix("kassa").filename_suffix("log").build(dir));
    let (guard, broken) = match file {
        Some(Ok(file)) => {
            let (writer, guard) = tracing_appender::non_blocking(file);
            format.with_writer(writer).init();
            (Some(guard), None)
        }
        other => {
            format.init();
            (None, other.and_then(Result::err))
        }
    };
    if let Some(e) = broken {
        // Диск полон или папка закрыта — касса всё равно работает
        tracing::error!("журнал не открылся: {e}");
    }
    panic::set_hook(Box::new(|about| tracing::error!("паника: {about}")));
    guard
}
