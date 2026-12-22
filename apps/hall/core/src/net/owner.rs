//! Поток — хозяин зала. База SQLite одна, писать в неё может один; здесь это не правило, а устройство: зал лежит внутри
//! потока, наружу отдан только ящик для работы.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::thread;

use tokio::sync::{mpsc, oneshot};

use crate::errors::{Error, Result};
use crate::hall::Hall;
use crate::protocol::PcState;

/// Часы кассы, мс; в проверках подставляются свои
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

/// Ответить тому, кто просил. Отдельно от самой работы: сначала экраны уходят на компьютеры, потом — ответ
type Reply = Box<dyn FnOnce() + Send>;
type Job = Box<dyn FnOnce(&mut Hall, i64) -> Reply + Send>;

#[derive(Clone)]
pub struct Owner(mpsc::Sender<Job>);

impl Owner {
    /// Отдать зал потоку. `show` получает экраны, изменившиеся от каждой работы, — звать это самому не нужно и забыть нельзя
    pub fn start(mut hall: Hall, clock: Clock, show: impl Fn(Vec<(i64, PcState)>) + Send + 'static) -> std::io::Result<(Self, thread::JoinHandle<()>)> {
        let (jobs, mut inbox) = mpsc::channel::<Job>(256);
        let thread = thread::Builder::new().name("hall".to_owned()).spawn(move || {
            while let Some(job) = inbox.blocking_recv() {
                // Паника в одном действии — отказ этого действия: запись в базу откатилась, касса работает дальше
                let reply = catch_unwind(AssertUnwindSafe(|| job(&mut hall, clock()))).ok();
                let changed = hall.take_changed();
                match hall.screens(clock(), &changed) {
                    Ok(screens) => show(screens),
                    Err(e) => {
                        eprintln!("[hall] экраны не посчитаны, повторю со следующим действием: {e}");
                        hall.put_back_changed(changed);
                    }
                }
                if let Some(reply) = reply {
                    reply();
                }
            }
        })?;
        Ok((Self(jobs), thread))
    }

    /// Сделать что-то с залом. Вторым приходит время кассы
    pub async fn ask<T: Send + 'static>(&self, f: impl FnOnce(&mut Hall, i64) -> Result<T> + Send + 'static) -> Result<T> {
        let (tx, rx) = oneshot::channel();
        let job: Job = Box::new(move |hall, now| {
            let out = f(hall, now);
            Box::new(move || drop(tx.send(out)))
        });
        self.0.send(job).await.map_err(|_| Error::hall("STOPPED", "Касса закрывается"))?;
        rx.await.map_err(|_| Error::hall("INTERNAL", "Не получилось — подойдите к администратору"))?
    }
}
