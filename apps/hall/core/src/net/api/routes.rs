//! Сами адреса. Каждый — несколько строк: форма уже проверена, замок уже пройден, экраны обновятся сами.

use std::collections::HashMap;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::http::header::{CONTENT_LENGTH, CONTENT_TYPE};
use axum::response::IntoResponse;
use axum::routing::{get, post, put};
use axum::{Extension, Json, Router};
use serde::Serialize;
use serde_json::{Value, json};
use tokio::fs::File;
use tokio::task::spawn_blocking;
use tokio_util::io::ReaderStream;

use super::{Answer, App, Form, Nth, Peer, Who, done, forms, token_of};
use crate::backup::{Backups, Kind};
use crate::billing::Tariff;
use crate::check::{Exact, Id, Text, Whole};
use crate::db::Db;
use crate::errors::{Code, Error, Result};
use crate::hall::{BookingId, GameId, GuestId, PackageId, PcId, SessionId, ShiftId, StaffId, TopupId};
use crate::hall::{
    Buy, Hall, MapPc, NewBooking, NewGuest, NewPackage, NewSale, NewStaff, Package, Part, Right, Rights, Role, ShiftView, StaffEdit, Switch, Tier,
};
use crate::license::LicenseStatus;
use crate::net::kassa::Kassa;
use crate::net::link::Reported;
use crate::net::site::{Cloud, CloudBrief};
use crate::net::wake::adapters;
use crate::updates::Updates;

type Args = Query<HashMap<String, String>>;

/// То, что видит и делает любой вошедший
pub fn staff() -> Router<App> {
    Router::new()
        .route("/logout", post(logout))
        .route("/me", get(me))
        .route("/license", get(license))
        .route("/hall", get(hall))
        // Правила клуба: видит каждый, меняет администратор
        .route("/rights", get(|State(app): State<App>, who: Who| async move { app.act(who, |h, _, _| h.rights()).await }))
        .route("/referral", get(|State(app): State<App>, who: Who| async move { app.act(who, |h, _, _| h.referral_rules()).await }))
        .route("/discounts", get(|State(app): State<App>, who: Who| async move { app.act(who, |h, _, _| h.discount_rules()).await }))
        .route("/guest-rules", get(|State(app): State<App>, who: Who| async move { app.act(who, |h, _, _| h.guest_rules()).await }))
        // Компьютеры
        .route(
            "/pcs/{id}/call/ack",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<PcId>| async move { app.just(who, move |h, by, _| h.answer_call(by, id)).await }),
        )
        .route("/hardware", get(|State(app): State<App>, who: Who| async move { app.act(who, |h, _, _| h.hardware()).await }))
        .route("/pcs/{id}/wake", post(wake))
        .route("/pcs/{id}/service", post(service))
        .route("/pcs/{id}/message", post(message))
        .route("/pcs/{id}/power", post(power))
        .route("/pcs/{id}/sound", post(sound))
        .route("/pcs/{id}/volume", post(volume))
        .route("/pcs/{id}/screenshot", post(screenshot))
        // Брони
        .route("/bookings", get(bookings).post(book))
        .route(
            "/bookings/{id}/cancel",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<BookingId>| async move { app.act(who, move |h, by, _| h.cancel_booking(by, id)).await }),
        )
        // Сессии
        .route("/quote", post(quote))
        .route("/sessions", get(sessions).post(start))
        .route("/sessions/offline", get(offline))
        .route("/sessions/pause-offline", post(pause_offline))
        .route("/sessions/{id}/adjust", post(adjust))
        .route("/sessions/{id}/extend", post(extend))
        .route(
            "/sessions/{id}/pause",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<SessionId>| async move { app.act(who, move |h, by, _| h.pause_session(by, id, None)).await }),
        )
        .route(
            "/sessions/{id}/resume",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<SessionId>| async move { app.act(who, move |h, by, _| h.resume_session(by, id)).await }),
        )
        .route("/sessions/{id}/move", post(move_session))
        .route(
            "/sessions/{id}/stop",
            get(|State(app): State<App>, who: Who, Nth(id): Nth<SessionId>| async move { app.act(who, move |h, by, _| h.preview_stop(id, by.now)).await })
                .post(stop),
        )
        // Бар
        .route("/bar", get(bar))
        .route("/bar/sales", post(sell))
        // Гости
        .route("/guests", get(guests).post(add_guest))
        .route(
            "/guests/{id}",
            get(|State(app): State<App>, who: Who, Nth(id): Nth<GuestId>| async move { app.act(who, move |h, by, _| h.guest_card(id, by.now)).await })
                .put(edit_guest),
        )
        .route("/guests/{id}/topup", post(top_up))
        .route(
            "/guests/{id}/renew",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<GuestId>| async move { app.act(who, move |h, by, _| h.renew_guest(by, id)).await }),
        )
        .route("/guests/{id}/credit", post(credit))
        .route("/guests/{id}/payout", post(payout))
        .route("/guests/{id}/online-topup", post(online_topup))
        .route("/online-topups/{id}", get(check_topup))
        // Смена и журнал
        .route("/shifts", get(shifts))
        .route("/shifts/{id}/report", get(shift_report))
        .route("/shift/open", post(open_shift))
        .route("/shift/collect", post(collect))
        .route("/shift/close", post(close_shift))
        .route("/journal", get(|State(app): State<App>, who: Who| async move { app.act(who, |h, _, role| h.journal_for(role, 200)).await }))
        .route("/links", get(links))
        // Связь с сайтом
        .route("/cloud", get(cloud))
        .route("/cloud/sync", post(cloud_sync))
}

/// То, что меняет только администратор
pub fn admin() -> Router<App> {
    Router::new()
        .route("/updates", get(updates))
        .route("/updates/rollout", put(rollout))
        .route(
            "/enroll",
            get(enrollment).post(enroll).delete(|State(app): State<App>, who: Who| async move { app.just(who, |h, by, _| h.stop_enrollment(by)).await }),
        )
        .route("/referral", put(set_referral))
        .route("/discounts", put(set_discounts))
        .route("/rights", put(set_rights))
        .route("/guest-rules", put(set_guest_rules))
        .route("/booking-rules", put(set_booking_rules))
        .route("/bonus", put(set_bonus))
        .route("/pcs", post(add_pc))
        .route("/pcs/import", post(import_pcs))
        .route("/pcs/{id}", put(rename_pc).delete(remove_pc))
        .route(
            "/pcs/{id}/code",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<PcId>| async move { app.act(who, move |h, by, _| h.new_pair_code(by.now, id)).await }),
        )
        .route(
            "/pcs/{id}/hardware/check",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<PcId>| async move { app.just(who, move |h, by, _| h.check_hardware(by, id)).await }),
        )
        .route("/tariffs", put(set_tariff))
        .route("/tariffs/remove", post(remove_tariff))
        .route("/packages", post(add_package))
        .route("/packages/{id}", put(edit_package).delete(remove_package))
        .route("/exit-pin", get(exit_pin).put(set_exit_pin))
        .route("/games", get(games).post(add_game))
        .route("/games/stats", get(game_stats))
        .route("/games/{id}", put(edit_game))
        .route(
            "/games/{id}/remove",
            post(|State(app): State<App>, who: Who, Nth(id): Nth<GameId>| async move { app.just(who, move |h, by, _| h.remove_game(by, id)).await }),
        )
        .route("/apps-control", get(apps_control).put(set_apps_control))
        .route("/screenshots", get(screenshots).put(set_screenshots))
        .route("/cleanup", get(cleanup).put(set_cleanup))
        .route("/backups", get(backups).post(make_backup))
        .route("/backups/restore", post(restore))
        .route("/backups/restore/cancel", post(cancel_restore))
        .route("/club", put(set_club))
        .route("/network", get(network).put(set_network))
        .route("/staff", get(|State(app): State<App>, who: Who| async move { app.act(who, |h, _, _| h.staff()).await }).post(add_staff))
        .route("/staff/{id}", put(edit_staff))
        .route("/cloud/guests", post(cloud_guests))
        .route("/cloud/pair", post(cloud_pair))
        .route("/cloud/unlink", post(cloud_unlink))
        .route("/cloud/retry", post(cloud_retry))
}

/* ============================== Вход ============================== */

pub async fn status(State(app): State<App>) -> Answer {
    let mut about = app.kassa.hall.ask(|h, _| Ok(json!({ "setup": h.no_staff()?, "club": h.club_name()? }))).await?;
    if let Some(logins) = app.house.show.get() {
        about["demo"] = json!({ "logins": logins });
    }
    Ok(Json(about))
}

pub async fn setup(State(app): State<App>, Form(f): Form<forms::Setup>) -> Answer<impl Serialize> {
    let (login, password) = (f.login.take(), f.password.take());
    let boss = NewStaff { login: login.clone(), name: f.name.take(), password: password.clone(), role: Role::Admin };
    let club = f.club_name.take();
    app.kassa
        .hall
        .ask(move |h, now| {
            if !h.no_staff()? {
                return Err(Error::hall(Code::SetupDone, "Касса уже настроена"));
            }
            // Сначала сотрудник: неверный логин — и название не меняется
            h.add_staff(crate::hall::By { now, operator: "" }, &boss)?;
            h.set_club_name(&club)
        })
        .await?;
    enter(&app.kassa, login, password).await
}

async fn enter(kassa: &Kassa, login: String, password: String) -> Answer<impl Serialize + use<>> {
    let question = kassa.hall.ask(move |h, now| h.staff_question(now, &login)).await?;
    let answer = kassa.check(question, password).await?;
    Ok(Json(kassa.hall.ask(move |h, now| h.enter(now, &answer)).await?))
}

pub async fn login(State(app): State<App>, Extension(peer): Extension<Peer>, Form(f): Form<forms::Login>) -> Answer<impl Serialize> {
    let ip = peer.0.ip();
    app.house.gate.check(ip)?;
    let (login, password) = (f.login.take(), f.password.take());
    let out = async {
        // Логин Tillo проверяет сайт, свой — касса
        if let Some(cloud) = &app.cloud {
            cloud.staff_login(&login, &password).await?;
        }
        enter(&app.kassa, login, password).await
    };
    let out = out.await;
    match &out {
        Ok(_) => app.house.gate.count(ip, true),
        Err(e) if e.code == Code::BadCredentials => app.house.gate.count(ip, false),
        Err(_) => {}
    }
    out
}

async fn logout(State(app): State<App>, who: Who, headers: HeaderMap) -> Answer {
    let token = token_of(&headers);
    app.just(who, move |h, _, _| h.leave(&token)).await
}

async fn me(State(app): State<App>, who: Who) -> Answer {
    let person = json!(who.0);
    let rights = app.work(who, |h, _, role| h.rights_of(role)).await?;
    let mut out = person;
    out["rights"] = json!(rights);
    Ok(Json(out))
}

#[derive(Serialize)]
struct License {
    #[serde(flatten)]
    status: LicenseStatus,
    /// Почему последняя присланная сайтом лицензия не принята
    error: Option<String>,
}

fn license_of(h: &Hall, now: i64, cloud: Option<&Cloud>) -> License {
    License { status: h.license(now), error: cloud.and_then(Cloud::license_error) }
}

async fn license(State(app): State<App>, who: Who) -> Answer<impl Serialize> {
    let cloud = app.cloud.clone();
    app.act(who, move |h, by, _| Ok(license_of(h, by.now, cloud.as_ref()))).await
}

/* ============================== Выпуски программы ПК ============================== */

/// Проверка выпуска читает его целиком — в стороне от кассы
async fn with_updates<T: Send + 'static>(app: &App, f: impl FnOnce(&Updates) -> Result<T> + Send + 'static) -> Result<Option<T>> {
    let Some(updates) = app.house.updates.clone() else { return Ok(None) };
    spawn_blocking(move || f(&updates)).await.unwrap_or_else(|_| Err(Error::hall(Code::Internal, "Выпуски не читаются"))).map(Some)
}

async fn updates(State(app): State<App>, who: Who) -> Answer {
    let releases = with_updates(&app, Updates::list).await?.unwrap_or_default();
    let (list, rollout) = app.work(who, |h, _, _| Ok((h.versions()?, h.rollout()?))).await?;
    let pcs: Vec<Value> = list
        .into_iter()
        .map(|(id, name, version)| json!({ "id": id, "name": name, "version": version, "online": app.kassa.online(id), "update": app.kassa.reported(id).and_then(|r| r.update) }))
        .collect();
    let updates = app.house.updates.as_ref();
    Ok(Json(json!({
        "enabled": updates.is_some_and(|u| u.enabled()),
        "dir": updates.map(|u| u.dir()),
        "releases": releases,
        "rollout": rollout,
        "pcs": pcs,
    })))
}

/// Начать раздачу выпуска всем компьютерам или остановить её
async fn rollout(State(app): State<App>, who: Who, Form(f): Form<forms::Rollout>) -> Answer {
    let offer = match f.version {
        None => None,
        Some(v) => {
            let release = with_updates(&app, move |u| u.get(&v)).await?.flatten();
            Some(release.ok_or_else(|| Error::hall(Code::ReleaseBad, "Этот выпуск нельзя раздавать: нет проверенной подписи или файла"))?.offer(f.auto))
        }
    };
    app.just(who, move |h, by, _| h.set_rollout(by, offer)).await
}

/// Файл выпуска: только компьютеру зала, по его ключу, и только тот, что касса сейчас раздаёт. Отдаётся потоком
pub async fn pc_update(State(app): State<App>, Path(version): Path<String>, headers: HeaderMap) -> std::result::Result<impl IntoResponse, super::Refusal> {
    let key = headers.get("x-pc-key").and_then(|k| k.to_str().ok()).filter(|k| k.len() >= 20).unwrap_or("").to_owned();
    let (known, rollout) = app.kassa.hall.ask(move |h, _| Ok((h.pc_by_key(&key)?.is_some(), h.rollout()?))).await?;
    if !known {
        return Err(Error::hall(Code::Auth, "Нет доступа").into());
    }
    let release = if rollout.is_some_and(|r| r.version == version) { with_updates(&app, move |u| u.get(&version)).await?.flatten() } else { None };
    let release = release.ok_or_else(|| Error::hall(Code::NotFound, "Такой выпуск не раздаётся"))?;
    let file = File::open(&release.path).await.map_err(Error::from)?;
    let head = [(CONTENT_TYPE, "application/octet-stream".to_owned()), (CONTENT_LENGTH, release.size.to_string())];
    Ok((head, Body::from_stream(ReaderStream::new(file))))
}

/// Логотип клуба для экрана компьютера — тоже по его ключу. В адресе отпечаток: сменили логотип — это другой адрес
pub async fn pc_logo(State(app): State<App>, Path(hash): Path<String>, headers: HeaderMap) -> std::result::Result<impl IntoResponse, super::Refusal> {
    let key = headers.get("x-pc-key").and_then(|k| k.to_str().ok()).filter(|k| k.len() >= 20).unwrap_or("").to_owned();
    let (known, logo) = app.kassa.hall.ask(move |h, _| Ok((h.pc_by_key(&key)?.is_some(), h.brand_logo(&hash)?))).await?;
    if !known {
        return Err(Error::hall(Code::Auth, "Нет доступа").into());
    }
    let logo = logo.ok_or_else(|| Error::hall(Code::NotFound, "Такого логотипа нет"))?;
    Ok(([(CONTENT_TYPE, "application/octet-stream")], logo))
}

/* ============================== Связь с сайтом ============================== */

impl App {
    fn site(&self) -> Result<&Cloud> {
        self.cloud.as_ref().ok_or_else(|| Error::hall(Code::NoCloud, "В этой кассе связь с сайтом выключена"))
    }
}

async fn cloud(State(app): State<App>, who: Who) -> Answer {
    let Some(cloud) = app.cloud.clone() else { return Ok(Json(json!({ "enabled": false }))) };
    let (site, items) = app.work(who, |h, _, _| Ok((h.site_view()?, h.site_rejected()?))).await?;
    let mut out = json!(cloud.with(site));
    out["enabled"] = json!(true);
    out["rejectedItems"] = json!(items);
    Ok(Json(out))
}

async fn cloud_sync(State(app): State<App>, _: Who) -> Answer<impl Serialize> {
    Ok(Json(app.site()?.sync(true).await?))
}

async fn cloud_pair(State(app): State<App>, _: Who, Form(f): Form<forms::Pair>) -> Answer<impl Serialize> {
    let cloud = app.site()?;
    Ok(Json(cloud.pair(&f.code).await?))
}

async fn cloud_unlink(State(app): State<App>, _: Who) -> Answer {
    app.site()?.unlink().await?;
    Ok(done())
}

/// Причину отказа устранили (например, поправили часы) — отклонённое снова встаёт в очередь
async fn cloud_retry(State(app): State<App>, who: Who) -> Answer<impl Serialize> {
    app.work(who, |h, _, _| h.site_retry()).await?;
    Ok(Json(app.site()?.sync(true).await?))
}

/// После переустановки кассы: гости и балансы, как их помнит сайт
async fn cloud_guests(State(app): State<App>, _: Who) -> Answer {
    Ok(Json(json!({ "added": app.site()?.restore_guests().await? })))
}

async fn online_topup(State(app): State<App>, who: Who, Nth(id): Nth<GuestId>, Form(f): Form<forms::OnlineTopup>) -> Answer<impl Serialize> {
    let (amount, operator) = (f.amount.get(), who.0.name.clone());
    app.work(who, move |h, _, _| h.check_topup(amount)).await?;
    Ok(Json(app.site()?.create_topup(id, amount, operator).await?))
}

async fn check_topup(State(app): State<App>, _: Who, Nth(id): Nth<TopupId>) -> Answer<impl Serialize> {
    Ok(Json(app.site()?.check_topup(id).await?))
}

/* ============================== Зал ============================== */

/// Всё, что рисует карта зала. Экран спрашивает это раз в две секунды — поэтому структура, а не дерево значений: сразу в текст
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HallScreen {
    now: i64,
    tz_offset_min: i64,
    club: String,
    shift: Option<ShiftView>,
    license: License,
    rights: Rights,
    pcs: Vec<OnMap>,
    tariffs: Vec<Tariff>,
    packages: Vec<Package>,
    bonus_tiers: Vec<Tier>,
    prices_from_site: bool,
    screenshots: bool,
    /// Коротко о связи с сайтом — для значка в шапке
    cloud: Option<CloudBrief>,
    demo: bool,
}

#[derive(Serialize)]
struct OnMap {
    #[serde(flatten)]
    pc: MapPc,
    /// Что компьютер показывает на самом деле: расходится с нужным — касса подсвечивает
    reported: Option<Reported>,
}

async fn hall(State(app): State<App>, who: Who) -> Answer<impl Serialize> {
    let (kassa, cloud, demo) = (app.kassa.clone(), app.cloud.clone(), app.house.show.get().is_some());
    app.act(who, move |h, by, role| {
        Ok(HallScreen {
            now: by.now,
            tz_offset_min: h.tz(),
            club: h.club_name()?,
            shift: h.current_shift()?.map(|s| h.shift_for(role, s)).transpose()?,
            license: license_of(h, by.now, cloud.as_ref()),
            rights: h.rights_of(role)?,
            pcs: h.map(by.now, |id| kassa.presence(id))?.into_iter().map(|pc| OnMap { reported: kassa.reported(pc.id), pc }).collect(),
            tariffs: h.tariffs()?,
            packages: h.packages()?,
            bonus_tiers: h.bonus_tiers()?,
            prices_from_site: h.prices_from_site()?,
            screenshots: h.screenshots_allowed()?,
            cloud: cloud.as_ref().map(|c| h.site_view().map(|v| c.with(v).into())).transpose()?,
            demo,
        })
    })
    .await
}

async fn add_pc(State(app): State<App>, who: Who, Form(f): Form<forms::Pc>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.add_pc(by, &f.name.take(), &f.zone.take(), &f.mac.map(Text::take).unwrap_or_default())).await
}

async fn import_pcs(State(app): State<App>, who: Who, Form(f): Form<forms::PcImport>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.import_pcs(by, &f.text.take(), f.dry_run)).await
}

async fn rename_pc(State(app): State<App>, who: Who, Nth(id): Nth<PcId>, Form(f): Form<forms::Pc>) -> Answer {
    app.just(who, move |h, by, _| h.rename_pc(by, id, &f.name.take(), Some(&f.zone.take()), f.mac.map(Text::take).as_deref())).await
}

async fn remove_pc(State(app): State<App>, who: Who, Nth(id): Nth<PcId>) -> Answer {
    app.kassa.remove_pc(who.0.name, id).await?;
    Ok(done())
}

async fn wake(State(app): State<App>, who: Who, Nth(id): Nth<PcId>) -> Answer {
    app.kassa.wake(&who.0.name, id).await?;
    Ok(Json(json!({ "sent": true })))
}

async fn service(State(app): State<App>, who: Who, Nth(id): Nth<PcId>, Form(f): Form<forms::On>) -> Answer {
    app.just(who, move |h, by, _| h.set_service(by, id, f.on)).await
}

fn delivered(ok: bool) -> Json<Value> {
    Json(json!({ "delivered": ok }))
}

async fn message(State(app): State<App>, _: Who, Nth(id): Nth<PcId>, Form(f): Form<forms::Message>) -> Json<Value> {
    delivered(app.kassa.message(id, &f.text.take()).await)
}

async fn power(State(app): State<App>, _: Who, Nth(id): Nth<PcId>, Form(f): Form<forms::Power>) -> Json<Value> {
    delivered(app.kassa.power(id, f.action).await)
}

async fn volume(State(app): State<App>, _: Who, Nth(id): Nth<PcId>, Form(f): Form<forms::Volume>) -> Json<Value> {
    delivered(app.kassa.volume(id, f.level.get()).await)
}

async fn sound(State(app): State<App>, who: Who, Nth(id): Nth<PcId>, Form(f): Form<forms::Muted>) -> Answer {
    app.just(who, move |h, by, _| h.set_muted(by, id, f.muted)).await
}

/// Кто смотрел экран гостя, остаётся в журнале
async fn screenshot(State(app): State<App>, who: Who, Nth(id): Nth<PcId>) -> Answer<impl Serialize> {
    let shot = app.kassa.screenshot(id).await?;
    app.work(who, move |h, by, _| h.note_pc(by, "pc.screenshot", Some(id), &json!({}))).await?;
    Ok(Json(shot))
}

async fn enrollment(State(app): State<App>, who: Who) -> Answer {
    app.act(who, |h, by, _| Ok(json!({ "enrollment": h.enrollment(by.now)? }))).await
}

async fn enroll(State(app): State<App>, who: Who, Form(f): Form<forms::Enroll>) -> Answer {
    app.act(who, move |h, by, _| Ok(json!({ "enrollment": h.start_enrollment(by, &f.zone.take())? }))).await
}

/* ============================== Брони ============================== */

const HOUR: i64 = 3_600_000;

/// Число в адресе; нет или не число — как если бы не назвали
fn arg(q: &HashMap<String, String>, name: &str) -> Option<i64> {
    q.get(name)?.parse().ok()
}

async fn bookings(State(app): State<App>, who: Who, Query(q): Args) -> Answer {
    app.act(who, move |h, by, _| {
        let (from, to) = (arg(&q, "from").unwrap_or(by.now - 12 * HOUR), arg(&q, "to").unwrap_or(by.now + 36 * HOUR));
        if to.saturating_sub(from) > 8 * 24 * HOUR {
            return Err(Error::hall(Code::Validation, "Период брони — не больше недели"));
        }
        Ok(json!({ "bookings": h.bookings(from, to)?, "rules": h.booking_rules()? }))
    })
    .await
}

async fn book(State(app): State<App>, who: Who, Form(f): Form<forms::Booking>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.book(by, &NewBooking::from(f))).await
}

async fn set_booking_rules(State(app): State<App>, who: Who, Form(f): Form<forms::Bookings>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.set_booking_rules(by, f.over(h.booking_rules()?))).await
}

/* ============================== Сессии ============================== */

/// Сколько минут и денег в покупке: новому гостю — с этой минуты, при продлении — с конца купленного
async fn quote(State(app): State<App>, who: Who, Form(f): Form<forms::Quote>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| {
        let buy = Buy::from(f.purchase.0);
        if let Some(session) = f.session_id {
            return h.quote_extend(session.get(), buy, by.now);
        }
        let pc = f.pc_id.ok_or_else(|| Error::hall(Code::Validation, "Укажите компьютер"))?;
        h.quote(&h.zone_of(pc.get())?, f.guest_id.map(Id::get), buy, by.now)
    })
    .await
}

async fn start(State(app): State<App>, who: Who, Form(f): Form<forms::Start>) -> Answer<impl Serialize> {
    Ok(Json(app.kassa.start(who.0.name, f.into()).await?))
}

async fn sessions(State(app): State<App>, who: Who, Query(q): Args) -> Answer<impl Serialize> {
    let current = q.get("shift").is_some_and(|s| s == "current");
    app.act(who, move |h, by, _| {
        // Смена закрыта — и сессий текущей смены нет
        let shift = if current { Some(h.current_shift()?.map_or(ShiftId(-1), |s| s.id)) } else { None };
        h.closed_sessions(by.now, 100, shift)
    })
    .await
}

async fn offline(State(app): State<App>, _: Who) -> Answer<impl Serialize> {
    Ok(Json(app.kassa.offline_sessions().await?))
}

async fn pause_offline(State(app): State<App>, who: Who, Form(f): Form<forms::PauseOffline>) -> Answer {
    let only = f.ids.map(|ids| ids.take().into_iter().map(Id::get).collect());
    let sessions = app.kassa.pause_offline(who.0.name, only).await?;
    Ok(Json(json!({ "paused": sessions.len(), "sessions": sessions })))
}

/// Подарить время или оштрафовать — каждому своё право
async fn adjust(State(app): State<App>, who: Who, Nth(id): Nth<SessionId>, Form(f): Form<forms::Adjust>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| {
        let minutes = f.minutes.get();
        let (right, refusal) = if minutes > 0 {
            (Right::Free, "Дарить бесплатное время может администратор")
        } else {
            (Right::Fine, "Штрафовать может администратор")
        };
        h.need(role, right, refusal)?;
        h.adjust_session(by, id, minutes, &f.reason.take())
    })
    .await
}

async fn extend(State(app): State<App>, who: Who, Nth(id): Nth<SessionId>, Form(f): Form<forms::Extend>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.extend_session(by, id, f.purchase.0.into(), &f.payment.0.into())).await
}

async fn move_session(State(app): State<App>, who: Who, Nth(id): Nth<SessionId>, Form(f): Form<forms::Move>) -> Answer<impl Serialize> {
    Ok(Json(app.kassa.move_session(who.0.name, id, f.to_pc_id.get(), f.ignore_booking).await?))
}

async fn stop(State(app): State<App>, who: Who, Nth(id): Nth<SessionId>, Form(f): Form<forms::Stop>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.stop_session(by, id, &f.payment.0.into(), f.refund_to)).await
}

/* ============================== Бар и гости ============================== */

async fn bar(State(app): State<App>, who: Who) -> Answer {
    app.act(who, |h, _, _| Ok(json!({ "products": h.products()?, "sales": h.sales(30)? }))).await
}

async fn sell(State(app): State<App>, who: Who, Form(f): Form<forms::Sale>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.sell(by, &NewSale::from(f))).await
}

async fn guests(State(app): State<App>, who: Who, Query(q): Args) -> Answer {
    app.act(who, move |h, by, role| {
        let total = if h.rights_of(role)?.has(Right::Revenue) { Some(h.total_balance()?) } else { None };
        Ok(json!({ "guests": h.guests(q.get("q").map_or("", String::as_str), 100, by.now)?, "total": total }))
    })
    .await
}

async fn add_guest(State(app): State<App>, who: Who, Form(f): Form<forms::GuestNew>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.add_guest(by, &NewGuest::from(f))).await
}

async fn edit_guest(State(app): State<App>, who: Who, Nth(id): Nth<GuestId>, Form(f): Form<forms::GuestChange>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| {
        // Лимит долга — это доверие клуба
        if f.credit_limit.is_some() && role != Role::Admin {
            return Err(Error::hall(Code::Forbidden, "Лимит долга назначает администратор"));
        }
        h.edit_guest(by, id, &f.into())
    })
    .await
}

async fn top_up(State(app): State<App>, who: Who, Nth(id): Nth<GuestId>, Form(f): Form<forms::TopUp>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.top_up(by, id, &f.pay(), &f.note.take(), f.confirmed)).await
}

async fn credit(State(app): State<App>, who: Who, Nth(id): Nth<GuestId>, Form(f): Form<forms::Credit>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| {
        h.need(role, Right::Credit, "Давать в долг может администратор")?;
        h.lend(by, id, f.amount.map(Whole::get))
    })
    .await
}

async fn payout(State(app): State<App>, who: Who, Nth(id): Nth<GuestId>, Form(f): Form<forms::Payout>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| {
        h.need(role, Right::Payout, "Выдавать остаток баланса деньгами может администратор")?;
        h.pay_out(by, id, f.amount.get(), Part::from(f.method), &f.note.take())
    })
    .await
}

/* ============================== Смена ============================== */

async fn shifts(State(app): State<App>, who: Who) -> Answer<impl Serialize> {
    app.act(who, |h, _, role| h.last_shifts(10)?.into_iter().map(|s| h.shift_for(role, s)).collect::<Result<Vec<_>>>()).await
}

/// X (смена открыта) и Z (сдана): в них вся выручка
async fn shift_report(State(app): State<App>, who: Who, Nth(id): Nth<ShiftId>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| {
        h.need(role, Right::Revenue, "Отчёт смены с выручкой может снять администратор")?;
        h.shift_report(by.now, id, by.operator)
    })
    .await
}

async fn open_shift(State(app): State<App>, who: Who, Form(f): Form<forms::ShiftOpen>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| h.open_shift(by, f.cash_start.get()).and_then(|s| h.shift_for(role, s))).await
}

async fn collect(State(app): State<App>, who: Who, Form(f): Form<forms::Collect>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| {
        h.need(role, Right::Collect, "Забирать наличные из кассы может администратор")?;
        let hide = !h.rights_of(role)?.has(Right::Revenue);
        h.collect_cash(by, f.amount.get(), &f.note.take(), hide).and_then(|s| h.shift_for(role, s))
    })
    .await
}

async fn close_shift(State(app): State<App>, who: Who, Form(f): Form<forms::ShiftClose>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, role| h.close_shift(by, f.cash_counted.get(), &f.note.take()).and_then(|s| h.shift_for(role, s))).await
}

async fn links(State(app): State<App>, who: Who, Query(q): Args) -> Answer<impl Serialize> {
    let days = arg(&q, "days").filter(|d| (1..=180).contains(d)).unwrap_or(7);
    app.act(who, move |h, by, _| h.link_history(by.now, days)).await
}

/* ============================== Цены и правила ============================== */

async fn set_tariff(State(app): State<App>, who: Who, Form(f): Form<forms::Tariff>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| {
        h.own_prices()?;
        let (zone, rate, bands) = f.parts();
        h.set_tariff(by, &zone, rate, &bands)?;
        h.tariffs()
    })
    .await
}

async fn remove_tariff(State(app): State<App>, who: Who, Form(f): Form<forms::Zone>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| {
        h.own_prices()?;
        h.remove_tariff(by, &f.zone.take())?;
        h.tariffs()
    })
    .await
}

async fn save_package(app: &App, who: Who, id: Option<PackageId>, f: forms::Package) -> Answer {
    app.act(who, move |h, by, _| {
        h.own_prices()?;
        Ok(json!({ "id": h.save_package(by, id, &NewPackage::from(f))? }))
    })
    .await
}

async fn add_package(State(app): State<App>, who: Who, Form(f): Form<forms::Package>) -> Answer {
    save_package(&app, who, None, f).await
}

async fn edit_package(State(app): State<App>, who: Who, Nth(id): Nth<PackageId>, Form(f): Form<forms::Package>) -> Answer {
    save_package(&app, who, Some(id), f).await
}

async fn remove_package(State(app): State<App>, who: Who, Nth(id): Nth<PackageId>) -> Answer {
    app.just(who, move |h, by, _| h.own_prices().and_then(|()| h.remove_package(by, id))).await
}

async fn set_bonus(State(app): State<App>, who: Who, Form(f): Form<forms::Bonus>) -> Answer {
    app.act(who, move |h, by, _| Ok(json!({ "tiers": h.set_bonus_tiers(by, &f.take())? }))).await
}

async fn set_referral(State(app): State<App>, who: Who, Form(f): Form<forms::Referral>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.set_referral_rules(by, f.over(h.referral_rules()?))).await
}

async fn set_discounts(State(app): State<App>, who: Who, Form(f): Form<forms::Discounts>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.set_discount_rules(by, &f.over(h.discount_rules()?))).await
}

async fn set_guest_rules(State(app): State<App>, who: Who, Form(f): Form<forms::Guests>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.set_guest_rules(by, &f.over(h.guest_rules()?))).await
}

async fn set_rights(State(app): State<App>, who: Who, Form(f): Form<forms::RightsChange>) -> Answer<Rights> {
    app.act(who, move |h, by, _| h.set_rights(by, f.over(h.rights()?))).await
}

/* ============================== Настройки зала ============================== */

async fn set_club(State(app): State<App>, who: Who, Form(f): Form<forms::Club>) -> Answer {
    app.act(who, move |h, _, _| {
        h.set_club_name(&f.club_name.take())?;
        Ok(json!({ "club": h.club_name()? }))
    })
    .await
}

async fn exit_pin(State(app): State<App>, who: Who) -> Answer {
    app.act(who, |h, _, _| Ok(json!({ "set": h.exit_pin_set()? }))).await
}

async fn set_exit_pin(State(app): State<App>, who: Who, Form(f): Form<forms::ExitPin>) -> Answer {
    app.act(who, move |h, by, _| {
        h.set_exit_pin(by, f.pin.map(Exact::take).as_deref())?;
        Ok(json!({ "set": h.exit_pin_set()? }))
    })
    .await
}

async fn screenshots(State(app): State<App>, who: Who) -> Answer {
    app.act(who, |h, _, _| Ok(json!({ "enabled": h.screenshots_allowed()? }))).await
}

async fn set_screenshots(State(app): State<App>, who: Who, Form(f): Form<forms::Enabled>) -> Answer {
    app.act(who, move |h, by, _| {
        h.set_switch(by, Switch::Screenshots, f.enabled)?;
        Ok(json!({ "enabled": f.enabled }))
    })
    .await
}

fn cleanup_view(h: &Hall) -> Result<Value> {
    let c = h.cleanup()?;
    Ok(json!({ "accounts": c.accounts, "apps": c.apps }))
}

async fn cleanup(State(app): State<App>, who: Who) -> Answer {
    app.act(who, |h, _, _| cleanup_view(h)).await
}

async fn set_cleanup(State(app): State<App>, who: Who, Form(f): Form<forms::Cleanup>) -> Answer {
    app.act(who, move |h, by, _| {
        for (what, on) in [(Switch::CleanupAccounts, f.accounts), (Switch::CleanupApps, f.apps)] {
            if let Some(on) = on {
                h.set_switch(by, what, on)?;
            }
        }
        cleanup_view(h)
    })
    .await
}

/// Список игр и что сообщили компьютеры: на скольких установлена каждая, что найдено, но ещё не в списке
async fn games(State(app): State<App>, who: Who) -> Answer {
    let (games, ids) = app.work(who, |h, _, _| Ok((h.games()?, h.pc_ids()?))).await?;
    let reports: Vec<_> = ids.into_iter().filter_map(|id| app.kassa.games(id)).collect();
    let mut found: Vec<(Value, usize, String)> = Vec::new();
    for f in reports.iter().flat_map(|r| &r.found) {
        let same = |kind, launch: &str| kind == f.kind && launch.to_lowercase() == f.launch.to_lowercase();
        if games.iter().any(|g| same(g.game.kind, &g.game.launch)) {
            continue;
        }
        let key = format!("{:?}:{}", f.kind, f.launch.to_lowercase());
        match found.iter_mut().find(|x| x.2 == key) {
            Some(x) => x.1 += 1,
            None => found.push((json!(f), 1, key)),
        }
    }
    found.sort_by_cached_key(|(f, pcs, _)| (std::cmp::Reverse(*pcs), f["name"].as_str().unwrap_or("").to_lowercase()));
    let with = |mut v: Value, key: &str, n: usize| {
        v[key] = json!(n);
        v
    };
    let installed = |id| reports.iter().filter(|r| r.installed.contains(&id)).count();
    Ok(Json(json!({
        "games": games.iter().map(|g| with(json!(g), "installedOn", installed(g.game.id))).collect::<Vec<_>>(),
        "reported": reports.len(),
        "found": found.into_iter().map(|(f, pcs, _)| with(f, "pcs", pcs)).collect::<Vec<_>>(),
    })))
}

async fn add_game(State(app): State<App>, who: Who, Form(f): Form<forms::Game>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.save_game(by, None, &f.into())).await
}

async fn edit_game(State(app): State<App>, who: Who, Nth(id): Nth<GameId>, Form(f): Form<forms::Game>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.save_game(by, Some(id), &f.into())).await
}

async fn game_stats(State(app): State<App>, who: Who, Query(q): Args) -> Answer<impl Serialize> {
    let days = if q.get("days").is_some_and(|d| d == "30") { 30 } else { 7 };
    app.act(who, move |h, by, _| h.game_stats(by.now, days)).await
}

/// Запуск только из списка и что компьютеры закрыли: по программе — на скольких, сколько раз, когда последний
async fn apps_control(State(app): State<App>, who: Who) -> Answer {
    let (control, ids) = app.work(who, |h, _, _| Ok((h.apps_control()?, h.pc_ids()?))).await?;
    let allowed: Vec<String> = control.allowed_apps.iter().map(|a| a.to_lowercase()).collect();
    let mut seen: Vec<(String, Value, i64)> = Vec::new();
    for b in ids.into_iter().flat_map(|id| app.kassa.blocked(id)) {
        let path = b.path.to_lowercase();
        if allowed.iter().any(|a| path.strip_prefix(a.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))) {
            continue;
        }
        if let Some((_, v, at)) = seen.iter_mut().find(|x| x.0 == path) {
            *at = b.at.max(*at);
            *v = json!({ "name": v["name"], "path": v["path"], "pcs": v["pcs"].as_i64().unwrap_or(0) + 1, "count": v["count"].as_i64().unwrap_or(0) + i64::from(b.count), "at": *at });
        } else {
            seen.push((path, json!({ "name": b.name, "path": b.path, "pcs": 1, "count": b.count, "at": b.at }), b.at));
        }
    }
    seen.sort_by_key(|x| std::cmp::Reverse(x.2));
    let mut out = json!(control);
    out["blocked"] = seen.into_iter().map(|x| x.1).collect();
    Ok(Json(out))
}

async fn set_apps_control(State(app): State<App>, who: Who, Form(f): Form<forms::Apps>) -> Answer {
    app.work(who.clone(), move |h, by, _| h.set_apps_control(by, &f.over(h.apps_control()?))).await?;
    apps_control(State(app), who).await
}

/// По каким адресам кассу видят компьютеры, какой адаптер у неё самой и пускать ли по Wi-Fi
async fn network(State(app): State<App>, who: Who) -> Answer {
    let wifi = app.work(who, |h, _, _| h.wifi_allowed()).await?;
    let (port, list) = (app.house.port, adapters());
    Ok(Json(json!({
        "port": port,
        "addresses": list.iter().map(|a| format!("{}:{port}", a.address)).collect::<Vec<_>>(),
        "adapters": list,
        "wifiAllowed": wifi,
        "certFingerprint": app.house.fingerprint,
    })))
}

async fn set_network(State(app): State<App>, who: Who, Form(f): Form<forms::Wifi>) -> Answer {
    app.work(who.clone(), move |h, by, _| h.set_switch(by, Switch::Wifi, f.wifi_allowed)).await?;
    network(State(app), who).await
}

async fn add_staff(State(app): State<App>, who: Who, Form(f): Form<forms::StaffNew>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.add_staff(by, &NewStaff::from(f))).await
}

async fn edit_staff(State(app): State<App>, who: Who, Nth(id): Nth<StaffId>, Form(f): Form<forms::StaffChange>) -> Answer<impl Serialize> {
    app.act(who, move |h, by, _| h.edit_staff(by, id, &StaffEdit::from(f))).await
}

/* ============================== Копии базы ============================== */

/// Работа с копиями — мимо зала: копия снимается отдельным соединением, касса в это время продаёт
async fn with_backups<T: Send + 'static>(app: &App, f: impl FnOnce(&Backups, &std::path::Path) -> Result<T> + Send + 'static) -> Result<T> {
    let house = app.house.clone();
    let work = move || {
        let (db, backups) = house.backups.as_ref().ok_or_else(|| Error::hall(Code::NoBackups, "В этой кассе копии базы выключены"))?;
        f(backups, db)
    };
    spawn_blocking(work).await.unwrap_or_else(|_| Err(Error::hall(Code::Internal, "Копия базы не получилась")))
}

async fn backups_view(app: &App) -> Result<Value> {
    let can = app.house.restart.is_some();
    with_backups(app, move |b, _| Ok(json!({ "dir": b.dir(), "items": b.list()?, "pending": b.pending_restore(), "canRestart": can }))).await
}

async fn backups(State(app): State<App>, _: Who) -> Answer {
    Ok(Json(backups_view(&app).await?))
}

async fn make_backup(State(app): State<App>, who: Who) -> Answer {
    let now = app.kassa.now();
    let made = with_backups(&app, move |b, db| b.make(&Db::open(db)?, Kind::Manual, now)).await?;
    app.work(who, move |h, by, _| h.note_pc(by, "backup.make", None, &json!({ "name": made.name }))).await?;
    Ok(Json(backups_view(&app).await?))
}

async fn restore(State(app): State<App>, who: Who, Form(f): Form<forms::Restore>) -> Answer {
    let chosen = with_backups(&app, move |b, _| b.request_restore(&f.name.take())).await?;
    app.work(who, move |h, by, _| h.note_pc(by, "backup.restore", None, &json!({ "name": chosen.name }))).await?;
    let mut out = backups_view(&app).await?;
    out["restarting"] = json!(app.house.restart.is_some());
    // Ответ уходит экрану, потом касса закрывается и запускается уже с копией
    if let Some(restart) = app.house.restart.clone() {
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            restart.notify_one();
        });
    }
    Ok(Json(out))
}

async fn cancel_restore(State(app): State<App>, _: Who) -> Answer {
    with_backups(&app, |b, _| b.cancel_restore()).await?;
    Ok(Json(backups_view(&app).await?))
}
