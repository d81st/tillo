//! Запросы экрана кассира. Сервер слушает сеть клуба, а в ней сидят гости, поэтому **закрыто всё, что не открыто явно**:
//! адреса лежат в трёх списках — [`open`], [`routes::staff`], [`routes::admin`], — и замок висит на списке, а не на адресе.
//! Забыть его на новом адресе нельзя.

mod forms;
mod routes;

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::body::to_bytes;
use axum::extract::{FromRequest, FromRequestParts, Path, Request, State};
use axum::http::header::{self, HeaderMap, HeaderValue};
use axum::http::request::Parts;
use axum::http::{Method, StatusCode, Uri};
use axum::middleware::{Next, from_fn, from_fn_with_state};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::sync::Notify;
use tokio::time::timeout;

use super::front::SLOW;
use super::kassa::Kassa;
use crate::backup::Backups;
use crate::check::Obj;
use crate::errors::{Error, Result};
use crate::hall::{By, Hall, Role, StaffView};

const BODY_MAX: usize = 256 * 1024;
const TRIES_MAX: u32 = 20;
const TRIES_WINDOW: Duration = Duration::from_secs(5 * 60);
/// Программа «Касса Tillo»: экран вшит в неё и ходит к кассе на этом же компьютере с такой меткой. Сайт в браузере поставить
/// её не может
const APP_ORIGINS: [&str; 3] = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

/// Дом кассы: то, что не зал, — порт, копии, перезапуск
pub struct House {
    pub port: u16,
    /// Отпечаток сертификата
    pub fingerprint: String,
    /// База и её копии
    pub backups: Option<(PathBuf, Backups)>,
    /// Кого разбудить, чтобы перезапустить кассу; нет — перезапускает администратор
    pub restart: Option<Arc<Notify>>,
    pub gate: Gate,
}

#[derive(Clone)]
pub struct App {
    pub kassa: Kassa,
    pub house: Arc<House>,
}

/// С какого адреса пришли
#[derive(Debug, Clone, Copy)]
pub(super) struct Peer(pub SocketAddr);

/* ============================== Кто пришёл ============================== */

/// Вошедший сотрудник. Появляется только после замка: в открытом адресе его взять неоткуда
#[derive(Debug, Clone)]
struct Who(StaffView);

impl<S: Sync> FromRequestParts<S> for Who {
    type Rejection = Refusal;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> std::result::Result<Self, Refusal> {
        parts.extensions.get::<Self>().cloned().ok_or_else(|| Refusal::from(sign_in()))
    }
}

/// Номер в адресе; не число — такого адреса нет
struct Nth(i64);

impl<S: Send + Sync> FromRequestParts<S> for Nth {
    type Rejection = Refusal;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> std::result::Result<Self, Refusal> {
        let text = Path::<String>::from_request_parts(parts, state).await.map(|p| p.0).unwrap_or_default();
        if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
            return Err(nowhere());
        }
        text.parse().map(Self).map_err(|_| nowhere())
    }
}

/// Проверенное тело запроса. Пустое — то же, что `{}`
struct Form<T>(T);

impl<S: Sync, T: DeserializeOwned> FromRequest<S> for Form<T> {
    type Rejection = Refusal;
    async fn from_request(req: Request, _: &S) -> std::result::Result<Self, Refusal> {
        let body = timeout(SLOW, to_bytes(req.into_body(), BODY_MAX)).await.map_err(|_| Error::hall("VALIDATION", "Запрос не дошёл целиком"))?;
        let bytes = body.map_err(|_| Error::hall("VALIDATION", "Слишком большой запрос"))?;
        let value: Value = if bytes.is_empty() {
            json!({})
        } else {
            serde_json::from_slice(&bytes).map_err(|_| Error::hall("VALIDATION", "Запрос не разобрать"))?
        };
        serde_path_to_error::deserialize(value).map(|Obj(form)| Self(form)).map_err(|e| {
            let field = e.path().iter().next().map(ToString::to_string).filter(|f| f != "?").or_else(|| missing(&e.inner().to_string()));
            Refusal {
                status: StatusCode::BAD_REQUEST, body: json!({ "error": "Неверные данные", "code": "VALIDATION", "field": field.unwrap_or_default() })
            }
        })
    }
}

/// Имя поля, которого не хватило
fn missing(e: &str) -> Option<String> {
    Some(e.strip_prefix("missing field `")?.split('`').next()?.to_owned())
}

/* ============================== Отказ ============================== */

#[derive(Debug)]
pub struct Refusal {
    status: StatusCode,
    body: Value,
}

fn status_of(code: &str) -> StatusCode {
    match code {
        "AUTH" | "BAD_CREDENTIALS" => StatusCode::UNAUTHORIZED,
        "FORBIDDEN" => StatusCode::FORBIDDEN,
        "NOT_FOUND" | "PC_NOT_FOUND" => StatusCode::NOT_FOUND,
        "PC_BUSY" | "PC_SERVICE" | "PC_OFFLINE" | "PC_NO_ANSWER" | "NO_SHIFT" | "NO_BALANCE" | "GUEST_BUSY" | "GUEST_OFF" | "SHIFT_OPEN" | "NOT_ACTIVE"
        | "DUPLICATE" | "LAST_ADMIN" | "SETUP_DONE" | "NO_CLOUD" | "ONLINE_OFF" | "PRICES_FROM_SITE" => StatusCode::CONFLICT,
        "LOCKED" | "RATE_LIMIT" => StatusCode::TOO_MANY_REQUESTS,
        "CLOUD_DOWN" | "STOPPED" => StatusCode::SERVICE_UNAVAILABLE,
        "INTERNAL" => StatusCode::INTERNAL_SERVER_ERROR,
        _ => StatusCode::BAD_REQUEST,
    }
}

impl From<Error> for Refusal {
    fn from(e: Error) -> Self {
        match e {
            Error::Hall { code, message } => Self { status: status_of(code), body: json!({ "error": message, "code": code }) },
            broken => {
                eprintln!("[api] {broken}");
                Self { status: StatusCode::INTERNAL_SERVER_ERROR, body: json!({ "error": "Ошибка сервера зала", "code": "INTERNAL" }) }
            }
        }
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        (self.status, Json(self.body)).into_response()
    }
}

fn sign_in() -> Error {
    Error::hall("AUTH", "Войдите в кассу")
}

pub(super) fn nowhere() -> Refusal {
    Error::hall("NOT_FOUND", "Нет такого адреса").into()
}

type Answer<T = Value> = std::result::Result<Json<T>, Refusal>;

/// «Сделано», когда ответить больше нечего
fn done() -> Json<Value> {
    Json(json!({ "ok": true }))
}

impl App {
    /// Сделать что-то с залом от имени сотрудника
    async fn work<T: Send + 'static>(&self, who: Who, f: impl FnOnce(&mut Hall, By, Role) -> Result<T> + Send + 'static) -> std::result::Result<T, Refusal> {
        Ok(self.kassa.hall.ask(move |h, now| f(h, By { now, operator: &who.0.name }, who.0.role)).await?)
    }

    /// Сделать и ответить тем, что получилось
    async fn act<T: Send + 'static>(&self, who: Who, f: impl FnOnce(&mut Hall, By, Role) -> Result<T> + Send + 'static) -> Answer<T> {
        self.work(who, f).await.map(Json)
    }

    /// Сделать, когда ответить больше нечего
    async fn just(&self, who: Who, f: impl FnOnce(&mut Hall, By, Role) -> Result<()> + Send + 'static) -> Answer {
        self.work(who, f).await.map(|()| done())
    }
}

/* ============================== Замки ============================== */

/// Подбор пароля с одного адреса: двадцать неудач за пять минут — и пауза
#[derive(Default)]
pub struct Gate(Mutex<HashMap<IpAddr, (u32, Instant)>>);

impl Gate {
    fn fails(&self) -> std::sync::MutexGuard<'_, HashMap<IpAddr, (u32, Instant)>> {
        let mut m = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        m.retain(|_, (_, since)| since.elapsed() < TRIES_WINDOW);
        m
    }

    fn check(&self, ip: IpAddr) -> Result<()> {
        if self.fails().get(&ip).is_some_and(|f| f.0 >= TRIES_MAX) {
            return Err(Error::hall("RATE_LIMIT", "Слишком много попыток входа — подождите несколько минут"));
        }
        Ok(())
    }

    fn count(&self, ip: IpAddr, right: bool) {
        let mut m = self.fails();
        if right {
            m.remove(&ip);
        } else {
            let f = m.entry(ip).or_insert((0, Instant::now()));
            *f = (f.0 + 1, Instant::now());
        }
    }
}

fn token_of(headers: &HeaderMap) -> String {
    headers.get(header::AUTHORIZATION).and_then(|h| h.to_str().ok()).and_then(|h| h.strip_prefix("Bearer ")).unwrap_or("").to_owned()
}

async fn signed_in(State(app): State<App>, mut req: Request, next: Next) -> std::result::Result<Response, Refusal> {
    let token = token_of(req.headers());
    let who = app.kassa.hall.ask(move |h, now| h.who(now, &token)).await?.ok_or_else(sign_in)?;
    req.extensions_mut().insert(Who(who));
    Ok(next.run(req).await)
}

async fn admin_only(who: Who, req: Request, next: Next) -> std::result::Result<Response, Refusal> {
    if who.0.role != Role::Admin {
        return Err(Error::hall("FORBIDDEN", "Это может только администратор кассы").into());
    }
    Ok(next.run(req).await)
}

/// Имя, которым запрос назвал кассу, — без порта
fn host_name(headers: &HeaderMap) -> &str {
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    match host.rsplit_once(':') {
        Some((name, port)) if port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => host,
    }
}

/// Первая настройка — только с самого компьютера кассы. Имя в запросе — тоже своё: сайт, чей адрес подменили на 127.0.0.1,
/// назовёт себя
async fn this_computer(req: Request, next: Next) -> std::result::Result<Response, Refusal> {
    let local = req.extensions().get::<Peer>().is_some_and(|p| p.0.ip().to_canonical().is_loopback());
    if !local || !matches!(host_name(req.headers()), "localhost" | "127.0.0.1" | "[::1]" | "tauri.localhost") {
        return Err(Error::hall("FORBIDDEN", "Первая настройка — только с компьютера кассы").into());
    }
    Ok(next.run(req).await)
}

/// Чужой сайт, открытый в браузере, — не экран кассы, даже если браузер на этом компьютере. Своя программа — с разрешением
async fn visitors(req: Request, next: Next) -> Response {
    let origin = req.headers().get(header::ORIGIN).cloned();
    let text = origin.as_ref().and_then(|o| o.to_str().ok()).unwrap_or("");
    let app = APP_ORIGINS.contains(&text);
    if origin.is_some() && !app {
        let from = text.parse::<Uri>().ok().and_then(|u| u.authority().map(ToString::to_string));
        let here = req.headers().get(header::HOST).and_then(|h| h.to_str().ok());
        if from.as_deref() != here {
            return Refusal::from(Error::hall("FORBIDDEN", "Запрос с чужого сайта")).into_response();
        }
    }
    // Защита Chromium от запросов в локальную сеть спрашивает отдельно
    let private = req.headers().get("access-control-request-private-network").is_some_and(|v| v == "true");
    let mut res = if app && req.method() == Method::OPTIONS { StatusCode::NO_CONTENT.into_response() } else { next.run(req).await };
    let h = res.headers_mut();
    if let Some(origin) = origin.filter(|_| app) {
        if res_is_preflight(h) {
            h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, POST, PUT, DELETE"));
            h.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("Authorization, Content-Type"));
            h.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("600"));
            if private {
                h.insert("access-control-allow-private-network", HeaderValue::from_static("true"));
            }
        }
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        h.insert(header::VARY, HeaderValue::from_static("Origin"));
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

/// Ответ на предварительный вопрос браузера пуст, у настоящего — всегда JSON
fn res_is_preflight(h: &HeaderMap) -> bool {
    !h.contains_key(header::CONTENT_TYPE)
}

/// Всё, что под `/api`
pub(super) fn routes(app: App) -> Router {
    let locked = from_fn_with_state(app.clone(), signed_in);
    let open = Router::new()
        .route("/status", get(routes::status))
        .route("/login", post(routes::login))
        .merge(Router::new().route("/setup", post(routes::setup)).route_layer(from_fn(this_computer)));
    let staff = routes::staff().route_layer(locked.clone());
    let admin = routes::admin().route_layer(from_fn(admin_only)).route_layer(locked);
    open.merge(staff)
        .merge(admin)
        .fallback(|| async { nowhere() })
        .method_not_allowed_fallback(|| async { nowhere() })
        .layer(from_fn(visitors))
        .layer(axum::extract::DefaultBodyLimit::disable())
        .with_state(app)
}
