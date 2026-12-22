//! Один порт кассы — два способа подключиться: открытый — только с самого компьютера кассы, шифрованный — для всех
//! остальных. Что это, видно по первому байту. Открытое соединение с чужого адреса получает только переадресацию на https:
//! пароли кассира и ключи компьютеров по сети открытым текстом не идут.

use std::net::SocketAddr;
use std::time::Duration;

use axum::Router;
use axum::extract::State;
use axum::extract::ws::WebSocketUpgrade;
use axum::http::{HeaderMap, Request, Uri};
use axum::response::Response;
use axum::routing::{any, get};
use hyper::body::Incoming;
use hyper::service::{Service, service_fn};
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use hyper_util::server::conn::auto::Builder;
use hyper_util::service::TowerToHyperService;
use tokio::io::{AsyncRead, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;

use super::api::{self, App, Peer};
use super::cert::Tls;
use super::kassa::Kassa;
use super::line::attend;
use super::ui::Ui;
use crate::protocol::SHOT_MAX;

/// Сколько ждать первого байта и рукопожатия
const KNOCK: Duration = Duration::from_secs(10);
/// Сколько ждать запрос целиком
pub(super) const SLOW: Duration = Duration::from_secs(30);
/// С этого байта начинается TLS
const TLS_HANDSHAKE: u8 = 0x16;

/// Всё, что отвечает на порту кассы: компьютеры, запросы экрана и сам экран
pub fn routes(app: App, ui: Ui) -> Router {
    let screen = move |uri: Uri, headers: HeaderMap| async move { ui.answer(&uri, &headers) };
    Router::new()
        .route("/agent", any(agent))
        .with_state(app.kassa.clone())
        .nest("/api", api::routes(app))
        .route("/api/", any(|| async { api::nowhere() }))
        .fallback(get(screen))
}

async fn agent(up: WebSocketUpgrade, State(kassa): State<Kassa>) -> Response {
    up.max_message_size(SHOT_MAX + 4096).max_frame_size(SHOT_MAX + 4096).on_upgrade(move |ws| attend(ws, kassa))
}

/// Принимать подключения, пока касса работает. `is_local` — свой ли адрес
pub async fn listen(listener: TcpListener, tls: Tls, app: Router, is_local: fn(&SocketAddr) -> bool) {
    loop {
        match listener.accept().await {
            Ok((socket, from)) => {
                tokio::spawn(open(socket, from, is_local(&from), tls.clone(), app.clone()));
            }
            // Кончились места под соединения: подождать, а не крутиться впустую
            Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
        }
    }
}

pub fn is_loopback(a: &SocketAddr) -> bool {
    a.ip().to_canonical().is_loopback()
}

async fn open(socket: TcpStream, from: SocketAddr, local: bool, tls: Tls, app: Router) {
    drop(socket.set_nodelay(true));
    let mut first = [0u8; 1];
    if !matches!(timeout(KNOCK, socket.peek(&mut first)).await, Ok(Ok(1))) {
        return;
    }
    if first[0] == TLS_HANDSHAKE {
        // Рукопожатие не удалось — чужая программа, а не ошибка кассы
        if let Ok(Ok(secure)) = timeout(KNOCK, tls.acceptor.accept(socket)).await {
            serve(secure, from, app).await;
        }
    } else if local {
        serve(socket, from, app).await;
    } else {
        redirect(socket).await;
    }
}

async fn serve(io: impl AsyncRead + AsyncWrite + Unpin + Send + 'static, from: SocketAddr, app: Router) {
    let app = TowerToHyperService::new(app);
    // Адрес пришедшего — из самого соединения, а не из запроса
    let service = service_fn(move |mut req: Request<Incoming>| {
        req.extensions_mut().insert(Peer(from));
        app.call(req)
    });
    let mut http = Builder::new(TokioExecutor::new()).http1_only();
    // Кто тянет запрос по букве, соединение не держит
    http.http1().timer(TokioTimer::new()).header_read_timeout(SLOW);
    drop(http.serve_connection_with_upgrades(TokioIo::new(io), service).await);
}

/// Куда идти вместо открытого соединения: https на тот же адрес. Лишние знаки в адресе — отказ
fn redirect_to(request: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(request);
    let mut lines = text.split("\r\n");
    let path = lines.next()?.split(' ').nth(1).filter(|p| p.len() <= 1000 && p.starts_with('/') && p.bytes().all(|b| b.is_ascii_graphic())).unwrap_or("/");
    let host = lines.find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("host")).map(|(_, v)| v.trim()))?;
    let ok = (1..=80).contains(&host.len()) && host.bytes().all(|b| b.is_ascii_alphanumeric() || b".:-[]".contains(&b));
    ok.then(|| format!("https://{host}{path}"))
}

async fn redirect(mut socket: TcpStream) {
    let mut buf = [0u8; 4096];
    let Ok(Ok(n)) = timeout(KNOCK, tokio::io::AsyncReadExt::read(&mut socket, &mut buf)).await else { return };
    let head = redirect_to(&buf[..n]).map_or_else(|| "HTTP/1.1 400 Bad Request".to_owned(), |to| format!("HTTP/1.1 308 Permanent Redirect\r\nLocation: {to}"));
    drop(timeout(KNOCK, socket.write_all(format!("{head}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes())).await);
    drop(socket.shutdown().await);
}
