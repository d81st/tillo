//! Игровой компьютер, которого нет: подключается к кассе как настоящая программа, показывает присланное состояние и подтверждает
//! его. Экрана и блокировки у него нет — только то, что видит касса.

use std::time::Duration;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio::time::{MissedTickBehavior, interval};
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

use crate::now;
use crate::protocol::{FoundGame, FromPc, GameKind, NetKind, PcState, Sensors, ShotMime, Sound, ToPc};

/// Как часто программа рассказывает о себе
const STATUS: Duration = Duration::from_secs(2);

pub struct SimPc {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
    state: PcState,
    /// Разница между часами кассы и своими
    offset: i64,
    volume: i64,
    sensors: Option<Sensors>,
}

/// Что «нашёл» компьютер сам
fn found() -> Vec<FoundGame> {
    let game = |kind, launch: &str, name: &str| FoundGame { kind, launch: launch.to_owned(), name: name.to_owned(), args: String::new() };
    vec![game(GameKind::Steam, "730", "Counter-Strike 2"), game(GameKind::Steam, "570", "Dota 2"), game(GameKind::Epic, "Fortnite", "Fortnite")]
}

const MINECRAFT: &str = r"C:\Games\Minecraft\Minecraft.exe";

fn read(m: &Message) -> Option<ToPc> {
    serde_json::from_str(m.to_text().ok()?).ok()
}

impl SimPc {
    /// Подключиться по ключу; `None` — касса не приняла
    pub async fn connect(port: u16, key: String, machine: String, net: NetKind, sensors: Option<Sensors>) -> Result<Option<Self>, Error> {
        let (mut ws, _) = connect_async(format!("ws://127.0.0.1:{port}/agent")).await?;
        send(&mut ws, &FromPc::Hello { key, machine, version: "sim".to_owned(), net: Some(net) }).await?;
        while let Some(m) = ws.next().await {
            match read(&m?) {
                Some(ToPc::Welcome { server_time, state, .. }) => {
                    let mut pc = Self { ws, state: *state, offset: server_time - now(), volume: 60, sensors };
                    pc.tell_games().await?;
                    pc.tell_status().await?;
                    return Ok(Some(pc));
                }
                Some(ToPc::Error { .. }) => return Ok(None),
                _ => {}
            }
        }
        Ok(None)
    }

    /// Работать, пока касса на связи
    pub async fn work(mut self) -> Result<(), Error> {
        let mut status = interval(STATUS);
        status.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                _ = status.tick() => self.tell_status().await?,
                m = self.ws.next() => match m {
                    Some(m) => if let Some(m) = read(&m?) { self.hear(m).await? },
                    None => return Ok(()),
                },
            }
        }
    }

    async fn hear(&mut self, m: ToPc) -> Result<(), Error> {
        let ack = |id| FromPc::Ack { id, ok: true, error: None };
        match m {
            ToPc::State { id, server_time, state } => {
                let games = state.games != self.state.games;
                (self.state, self.offset) = (*state, server_time - now());
                self.say(&ack(id)).await?;
                if games {
                    self.tell_games().await?;
                }
                self.tell_status().await
            }
            ToPc::Spent { session_id, minutes, sum } => {
                // Сумма прошлой сессии к новому гостю не попадает
                if let Some(s) = self.state.session.as_mut().filter(|s| s.id == session_id) {
                    s.spent = Some(crate::protocol::Spent { minutes, sum });
                }
                Ok(())
            }
            ToPc::Message { id, .. } | ToPc::Power { id, .. } => self.say(&ack(id)).await,
            ToPc::Volume { id, level } => {
                self.volume = level;
                self.say(&ack(id)).await?;
                self.tell_status().await
            }
            ToPc::Shot { id } => {
                let shot = if self.state.screenshots {
                    let data = BASE64_STANDARD.encode(self.picture());
                    FromPc::Shot { id, ok: true, mime: Some(ShotMime::Svg), data: Some(data), width: Some(1280), height: Some(720), error: None }
                } else {
                    let error = Some("Снимки экрана выключены в кассе".to_owned());
                    FromPc::Shot { id, ok: false, mime: None, data: None, width: None, height: None, error }
                };
                self.say(&shot).await
            }
            ToPc::Paired { .. } | ToPc::Welcome { .. } | ToPc::Result { .. } | ToPc::Error { .. } => Ok(()),
        }
    }

    /// Экран закрыт: нет сессии, пауза или время вышло — это компьютер видит сам, не дожидаясь кассы
    fn locked(&self) -> bool {
        let ended = |s: &crate::protocol::SessionState| s.ends_at.is_some_and(|at| now() + self.offset >= at);
        self.state.locked || self.state.session.as_ref().is_none_or(ended)
    }

    async fn tell_status(&mut self) -> Result<(), Error> {
        // Показания — один раз: касса помнит последние
        let sensors = self.sensors.take();
        let sound = Some(Some(Sound { muted: self.state.muted, volume: self.volume }));
        self.say(&FromPc::Status {
            locked: self.locked(),
            session_id: self.state.session.as_ref().map(|s| s.id.clone()),
            update: None,
            sound,
            hardware: None,
            sensors,
        })
        .await
    }

    async fn tell_games(&mut self) -> Result<(), Error> {
        let here = |g: &&crate::protocol::Game| matches!((g.kind, g.launch.as_str()), (GameKind::Steam, "730" | "570") | (GameKind::Exe, MINECRAFT));
        let installed = self.state.games.iter().filter(here).map(|g| g.id).collect();
        self.say(&FromPc::Games { installed, found: found() }).await
    }

    async fn say(&mut self, m: &FromPc) -> Result<(), Error> {
        send(&mut self.ws, m).await
    }

    /// Снимок — нарисованный «рабочий стол»
    fn picture(&self) -> String {
        let s = &self.state;
        let guest = s.session.as_ref().filter(|_| !self.locked()).map(|p| if p.guest.is_empty() { "Гость" } else { &p.guest });
        let title = match guest {
            Some(name) => format!("{name} — играет"),
            None if s.service => "На обслуживании".to_owned(),
            None => "Экран блокировки".to_owned(),
        };
        let words = format!("{} · {title}", s.pc_name).replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        let (back, y, desk) = match guest {
            Some(_) => (
                "#1d3b5c",
                670,
                "<rect x=\"120\" y=\"90\" width=\"1040\" height=\"520\" rx=\"8\" fill=\"#0f1726\" stroke=\"#3b82f6\" stroke-width=\"2\"/><text x=\"640\" y=\"380\" font-family=\"sans-serif\" font-size=\"56\" fill=\"#93c5fd\" text-anchor=\"middle\">CS2</text>",
            ),
            None => ("#0b0f19", 340, ""),
        };
        format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1280\" height=\"720\" viewBox=\"0 0 1280 720\"><rect width=\"1280\" height=\"720\" fill=\"{back}\"/>{desk}<text x=\"640\" y=\"{y}\" font-family=\"sans-serif\" font-size=\"36\" fill=\"#f1f5f9\" text-anchor=\"middle\">{words}</text></svg>"
        )
    }
}

async fn send(ws: &mut WebSocketStream<MaybeTlsStream<TcpStream>>, m: &FromPc) -> Result<(), Error> {
    let text = serde_json::to_string(m).map_err(|e| Error::Io(e.into()))?;
    ws.send(Message::text(text)).await
}
