//! Запросы экрана кассира. Сервер слушает сеть клуба, а в ней сидят гости, поэтому **закрыто всё, что не открыто явно**:
//! адреса лежат в трёх списках — [`open`], [`routes::staff`], [`routes::admin`], — и замок висит на списке, а не на адресе.
//! Забыть его на новом адресе нельзя.

mod forms;
mod routes;

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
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
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::sync::Notify;
use tokio::time::timeout;

use super::front::SLOW;
use super::kassa::Kassa;
use super::site::Cloud;
use crate::backup::Backups;
use crate::check::Obj;
use crate::errors::{Code, Error, Result};
use crate::hall::{By, Hall, Role, StaffView};
use crate::updates::Updates;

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
    /// Выпуски программы ПК
    pub updates: Option<Arc<Updates>>,
    /// Показ владельцу клуба: кем войти одной кнопкой — когда зал готов. У настоящей кассы нет
    pub show: OnceLock<&'static [ShowLogin]>,
}

/// Вход одной кнопкой: пароль показа известен всем
#[derive(Debug, Clone, Copy, Serialize)]
pub struct ShowLogin {
    pub title: &'static str,
    pub login: &'static str,
    pub password: &'static str,
}

#[derive(Clone)]
pub struct App {
    pub kassa: Kassa,
    /// Связь с сайтом; нет — касса живёт сама по себе
    pub cloud: Option<Cloud>,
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
struct Nth<T>(T);

impl<S: Send + Sync, T: From<i64>> FromRequestParts<S> for Nth<T> {
    type Rejection = Refusal;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> std::result::Result<Self, Refusal> {
        let text = Path::<String>::from_request_parts(parts, state).await.map(|p| p.0).unwrap_or_default();
        if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
            return Err(nowhere());
        }
        text.parse().map(|n: i64| Self(T::from(n))).map_err(|_| nowhere())
    }
}

/// Проверенное тело запроса. Пустое — то же, что `{}`
struct Form<T>(T);

impl<S: Sync, T: DeserializeOwned> FromRequest<S> for Form<T> {
    type Rejection = Refusal;
    async fn from_request(req: Request, _: &S) -> std::result::Result<Self, Refusal> {
        let body = timeout(SLOW, to_bytes(req.into_body(), BODY_MAX)).await.map_err(|_| Error::hall(Code::Validation, "Запрос не дошёл целиком"))?;
        let bytes = body.map_err(|_| Error::hall(Code::Validation, "Слишком большой запрос"))?;
        let value: Value = if bytes.is_empty() {
            json!({})
        } else {
            serde_json::from_slice(&bytes).map_err(|_| Error::hall(Code::Validation, "Запрос не разобрать"))?
        };
        serde_path_to_error::deserialize(value).map(|Obj(form)| Self(form)).map_err(|e| {
            let field = e.path().iter().next().map(ToString::to_string).filter(|f| f != "?").or_else(|| missing(&e.inner().to_string()));
            Refusal {
                code: Code::Validation, body: json!({ "error": "Неверные данные", "code": Code::Validation, "field": field.unwrap_or_default() })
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
    code: Code,
    body: Value,
}

/// У каждого отказа — свой ответ HTTP. Новый код компилятор попросит вписать и сюда
fn status_of(code: Code) -> StatusCode {
    match code {
        Code::Auth | Code::BadCredentials => StatusCode::UNAUTHORIZED,
        Code::Forbidden => StatusCode::FORBIDDEN,
        Code::NotFound | Code::PcNotFound => StatusCode::NOT_FOUND,
        Code::PcBusy
        | Code::PcService
        | Code::PcOffline
        | Code::PcNoAnswer
        | Code::NoShift
        | Code::NoBalance
        | Code::GuestBusy
        | Code::GuestOff
        | Code::ShiftOpen
        | Code::NotActive
        | Code::Duplicate
        | Code::LastAdmin
        | Code::SetupDone
        | Code::NoCloud
        | Code::OnlineOff
        | Code::PricesFromSite => StatusCode::CONFLICT,
        Code::Locked | Code::RateLimit => StatusCode::TOO_MANY_REQUESTS,
        Code::Stopped | Code::CloudDown => StatusCode::SERVICE_UNAVAILABLE,
        Code::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        Code::Ambiguous
        | Code::BadBackup
        | Code::BadLogin
        | Code::Booked
        | Code::BookingClosed
        | Code::Broken
        | Code::Busy
        | Code::Cert
        | Code::CloudStaff
        | Code::CodeBusy
        | Code::ConfirmLarge
        | Code::CreditLimit
        | Code::Expired
        | Code::NotEnoughCash
        | Code::NotNewGuest
        | Code::NotOnSale
        | Code::NoBackups
        | Code::NoMac
        | Code::NoPcs
        | Code::NoSession
        | Code::NoTariff
        | Code::Offline
        | Code::OutOfStock
        | Code::PaymentMismatch
        | Code::PcBooked
        | Code::ReferralPaid
        | Code::ReleaseBad
        | Code::Reserved
        | Code::RulesRequired
        | Code::ShotsOff
        | Code::ShotFailed
        | Code::ShotTimeout
        | Code::TooLittle
        | Code::TopupMin
        | Code::Unlimited
        | Code::Validation
        | Code::WakeFailed
        | Code::WrongZone
        | Code::AppRevoked
        | Code::BadCode
        | Code::Cloud
        | Code::CloudError
        | Code::LicenseBad
        | Code::LicenseExpired
        | Code::LicenseOld
        | Code::LicensePcs
        | Code::NeedOnline
        | Code::NotHallStaff => StatusCode::BAD_REQUEST,
    }
}

impl From<Error> for Refusal {
    fn from(e: Error) -> Self {
        match e {
            Error::Hall { code, message } => Self { code, body: json!({ "error": message, "code": code }) },
            broken => {
                tracing::error!("[api] {broken}");
                Self { code: Code::Internal, body: json!({ "error": "Ошибка сервера зала", "code": Code::Internal }) }
            }
        }
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        (status_of(self.code), Json(self.body)).into_response()
    }
}

fn sign_in() -> Error {
    Error::hall(Code::Auth, "Войдите в кассу")
}

pub(super) fn nowhere() -> Refusal {
    Error::hall(Code::NotFound, "Нет такого адреса").into()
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
            return Err(Error::hall(Code::RateLimit, "Слишком много попыток входа — подождите несколько минут"));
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
        return Err(Error::hall(Code::Forbidden, "Это может только администратор кассы").into());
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
        return Err(Error::hall(Code::Forbidden, "Первая настройка — только с компьютера кассы").into());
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
            return Refusal::from(Error::hall(Code::Forbidden, "Запрос с чужого сайта")).into_response();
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
        // Файл выпуска для компьютера зала: он входит своим ключом, а не как сотрудник
        .route("/pc-update/{version}", get(routes::pc_update))
        .route("/pc-logo/{hash}", get(routes::pc_logo))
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
