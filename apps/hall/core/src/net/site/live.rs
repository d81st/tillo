//! Постоянное подключение к сайту (учебник, глава 42): те же вызовы, что обычными запросами, и сайт сам говорит, что у него нового.
//! Нет его (старый сайт, прокси клуба, обрыв) — касса работает обычными запросами: ничего из учёта от него не зависит.
//!
//! Подключением владеет одна задача. Остальные видят только ящик для вызовов: пока он есть — подключение живо.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{Instant, sleep, sleep_until, timeout};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream, connect_async_tls_with_config};

use super::Event;
use super::wire::{Heard, Wire};

/// Сайт пингует раз в 25 секунд; молчит дольше — подключение мёртвое, хотя система этого ещё не заметила
const SILENCE: Duration = Duration::from_secs(70);
const HANDSHAKE: Duration = Duration::from_secs(15);
const RETRY_MIN: Duration = Duration::from_secs(3);
const RETRY_MAX: Duration = Duration::from_secs(5 * 60);

/// Метки «что нового» — те же, что в ответе на отметку «на связи»
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct News {
    pub online: Option<OnlinePay>,
    pub prices_version: Option<i64>,
    pub products_hash: Option<String>,
    pub staff_hash: Option<String>,
    /// Метка фирменного стиля; пустая — обычный вид; старый сайт не присылает
    pub brand: Option<String>,
    /// Сколько оплаченных пополнений ждёт на сайте
    pub online_topups_paid: Option<i64>,
    /// Поменяли лимиты долга
    pub credit: bool,
    pub server_time: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, serde::Serialize)]
#[serde(default)]
pub struct OnlinePay {
    pub on: bool,
    pub title: String,
    pub test: bool,
}

struct Call {
    method: &'static str,
    path: String,
    body: Option<Value>,
    reply: oneshot::Sender<Heard>,
}

/// Живое подключение: чьим ключом открыто и куда класть вызовы
struct Open {
    key: String,
    calls: mpsc::Sender<Call>,
}

#[derive(Clone, Default)]
pub struct Live(Arc<Mutex<Option<Open>>>);

/// Чем кончилось подключение
enum End {
    /// Сайт отключил кассу: ключ или модуль
    Refused,
    Lost,
    /// Ключ сменился или кассу закрывают
    Dropped,
}

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

impl Live {
    fn open(&self) -> std::sync::MutexGuard<'_, Option<Open>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Подключение есть; `key` — и именно с этим ключом
    pub fn ready(&self, key: &str) -> bool {
        self.open().as_ref().is_some_and(|o| o.key == key && !o.calls.is_closed())
    }

    /// Вызов через подключение. Внешний `None` — подключения нет, идти обычным запросом. Внутренний — ответа не будет: дошёл ли
    /// вызов, неизвестно, и повторять его другим путём нельзя (вторая ссылка на оплату гостю не нужна)
    pub async fn ask(&self, key: &str, method: &'static str, path: &str, body: Option<&Value>, within: Duration) -> Option<Option<Heard>> {
        let calls = self.open().as_ref().filter(|o| o.key == key).map(|o| o.calls.clone())?;
        let (reply, answer) = oneshot::channel();
        calls.send(Call { method, path: path.to_owned(), body: body.cloned(), reply }).await.ok()?;
        match timeout(within, answer).await {
            Ok(heard) => Some(heard.ok()),
            Err(_) => {
                // Не ответил вовремя — этому подключению больше не верим
                *self.open() = None;
                Some(None)
            }
        }
    }

    /// Держать подключение, пока есть ключ. После неудач — всё реже: зал из десятков клубов не ломится на сайт разом
    pub(super) async fn keep(self, wire: Wire, mut key: watch::Receiver<Option<String>>, events: mpsc::Sender<Event>) {
        let mut failures = 0u32;
        loop {
            let Some(now) = key.borrow_and_update().clone() else {
                failures = 0;
                if key.changed().await.is_err() {
                    return;
                }
                continue;
            };
            let end = match timeout(HANDSHAKE, connect(&wire, &now)).await {
                Ok(Ok(ws)) => self.serve(ws, &now, &mut key, &events, &mut failures).await,
                _ => End::Lost,
            };
            *self.open() = None;
            match end {
                End::Dropped => {
                    failures = 0;
                    continue;
                }
                // Обычный запрос узнает причину и забудет ключ
                End::Refused => drop(events.send(Event::Refused).await),
                End::Lost => {}
            }
            let pause = RETRY_MIN.saturating_mul(1 << failures.min(8)).min(RETRY_MAX);
            failures += 1;
            tokio::select! {
                // Половина паузы — случайная
                () = sleep(pause / 2 + pause / 2 * u32::from(noise()) / 256) => {}
                changed = key.changed() => if changed.is_err() { return },
            }
        }
    }

    async fn serve(&self, mut ws: Socket, key: &str, keys: &mut watch::Receiver<Option<String>>, events: &mpsc::Sender<Event>, failures: &mut u32) -> End {
        let (calls, mut inbox) = mpsc::channel::<Call>(64);
        *self.open() = Some(Open { key: key.to_owned(), calls });
        let mut waiting: HashMap<u64, oneshot::Sender<Heard>> = HashMap::new();
        let mut next = 0u64;
        let mut silence = Instant::now() + SILENCE;
        loop {
            tokio::select! {
                call = inbox.recv() => {
                    // Ящик закрыт: кто-то не дождался ответа и подключению больше не верит
                    let Some(c) = call else { return End::Lost };
                    next += 1;
                    waiting.retain(|_, w| !w.is_closed());
                    waiting.insert(next, c.reply);
                    let mut frame = json!({ "id": next, "method": c.method, "path": c.path });
                    if let Some(body) = c.body {
                        frame["body"] = body;
                    }
                    if ws.send(Message::text(frame.to_string())).await.is_err() {
                        return End::Lost;
                    }
                }
                heard = ws.next() => {
                    silence = Instant::now() + SILENCE;
                    let text = match heard {
                        Some(Ok(Message::Text(t))) => t,
                        Some(Ok(Message::Close(f))) => return if f.is_some_and(|f| matches!(u16::from(f.code), 4401 | 4403)) { End::Refused } else { End::Lost },
                        None | Some(Err(_)) => return End::Lost,
                        // Ответ на пинг библиотека шлёт сама
                        Some(Ok(_)) => continue,
                    };
                    let Ok(mut m) = serde_json::from_str::<Value>(&text) else { continue };
                    // Связь проверена по-настоящему, только когда сайт что-то сказал: иначе прокси, рвущий подключения, обнулял бы паузу
                    *failures = 0;
                    if m["t"] == "news" {
                        if let Ok(news) = serde_json::from_value(m) {
                            drop(events.send(Event::News(news)).await);
                        }
                    } else if let Some(reply) = m["id"].as_u64().and_then(|id| waiting.remove(&id)) {
                        let status = m["status"].as_u64().and_then(|s| u16::try_from(s).ok()).unwrap_or(500);
                        drop(reply.send(Heard { status, data: m["data"].take() }));
                    }
                }
                () = sleep_until(silence) => return End::Lost,
                changed = keys.changed() => if changed.is_err() || keys.borrow().as_deref() != Some(key) { return End::Dropped },
            }
        }
    }
}

async fn connect(wire: &Wire, key: &str) -> Result<Socket, WsError> {
    let mut req = format!("{}/api/club-app/live", wire.origin.replacen("http", "ws", 1)).into_client_request()?;
    // Ключ — в заголовке, а не в адресе: адреса попадают в журналы
    req.headers_mut().insert("X-App-Key", HeaderValue::from_str(key)?);
    let mut config = WebSocketConfig::default();
    config.max_message_size = Some(8 * 1024 * 1024);
    let (ws, _) = connect_async_tls_with_config(req, Some(config), true, Some(Connector::Rustls(wire.tls.clone()))).await?;
    Ok(ws)
}

fn noise() -> u8 {
    use aes_gcm::aead::{OsRng, rand_core::RngCore};
    let mut b = [0u8; 1];
    OsRng.fill_bytes(&mut b);
    b[0]
}
