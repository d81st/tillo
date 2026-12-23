//! Лицензия кассы: подписанная сайтом запись «бизнес, сколько компьютеров, до какого числа». Сайт продлевает её при обмене, пока
//! подписка действует. Без интернета касса работает по последней лицензии до конца срока; потом новые сессии не продаются, а
//! идущие не прерываются никогда. Ключ проверки не зашит или лицензии ещё не было — касса работает как раньше.

use base64::{Engine, engine::general_purpose::STANDARD};
use ring::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey};
use serde::{Deserialize, Serialize};

use crate::errors::{Code, Error, Result};
use crate::time::parse_iso;
use crate::words::words;

const DAY: i64 = 86_400_000;
/// За сколько до конца срока касса начинает предупреждать
const WARN: i64 = 2 * DAY;
/// Как часто запоминать виденное время
const TOUCH: i64 = 60_000;

/// Открытый ключ проверки подписи: ECDSA P-256
#[derive(Clone)]
pub struct PublicKey(UnparsedPublicKey<Vec<u8>>);

impl PublicKey {
    /// Из PEM. Пусто — проверка не настроена; не наш вид ключа — тоже `None`
    pub fn from_pem(pem: &str) -> Option<Self> {
        // Так начинается запись ключа P-256; дальше — сама точка, 65 байт
        const HEAD: [u8; 26] = [
            0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03,
            0x42, 0x00,
        ];
        let body: String = pem.lines().filter(|l| !l.starts_with("-----")).map(str::trim).collect();
        let der = STANDARD.decode(body).ok()?;
        let point = der.strip_prefix(HEAD.as_slice()).filter(|p| p.len() == 65)?;
        Some(Self(UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, point.to_vec())))
    }

    /// Подпись верна? Любая ошибка разбора — «нет»
    pub fn signed(&self, text: &str, signature: &str) -> bool {
        STANDARD.decode(signature).is_ok_and(|s| self.0.verify(text.as_bytes(), &s).is_ok())
    }
}

words! {
    pub enum LicenseState {
        /// Проверка не включена
        Off = "off",
        /// Лицензии ещё нет
        None = "none",
        Ok = "ok",
        Warn = "warn",
        Expired = "expired",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LicenseStatus {
    pub state: LicenseState,
    /// Сколько компьютеров разрешено; пусто — лицензии нет
    pub pcs: Option<i64>,
    pub until: Option<i64>,
    /// Состояние подписки бизнеса на сайте, когда лицензию выдали
    pub plan: Option<String>,
    pub message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Payload {
    v: i64,
    app: i64,
    pcs: i64,
    issued_at: String,
    until: String,
    state: String,
}

/// Как лежит в базе
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stored {
    payload: String,
    signature: String,
    fetched_at: i64,
    /// Самое позднее время, которое видела касса: перевод часов назад срок не продлевает
    max_seen: i64,
}

struct Held {
    /// Номер приложения на сайте, которому она выдана
    app: i64,
    stored: Stored,
    issued_at: i64,
    until: i64,
    pcs: i64,
    plan: String,
}

/// Лицензия, с которой работает касса. Подпись проверена при чтении — дальше ей верим
#[derive(Default)]
pub struct License {
    key: Option<PublicKey>,
    held: Option<Held>,
    /// В базе что-то лежало, но проверку не прошло
    broken: bool,
}

fn bad(why: &str) -> Error {
    Error::hall(Code::LicenseBad, why)
}

impl License {
    pub fn new(key: Option<PublicKey>, stored: Option<&str>) -> Self {
        let mut out = Self { key, held: None, broken: false };
        if let Some(raw) = stored {
            out.held = serde_json::from_str(raw).ok().and_then(|s: Stored| out.read(s).ok());
            out.broken = out.held.is_none();
        }
        out
    }

    pub fn enabled(&self) -> bool {
        self.key.is_some()
    }

    fn read(&self, stored: Stored) -> Result<Held> {
        let signed = self.key.as_ref().is_some_and(|k| k.signed(&format!("tillo-license|{}", stored.payload), &stored.signature));
        if !signed {
            return Err(bad("Подпись лицензии не сошлась — лицензия не принята"));
        }
        let p: Payload = serde_json::from_str(&stored.payload).map_err(|_| bad("Лицензия заполнена неверно"))?;
        let (Some(issued_at), Some(until)) = (parse_iso(&p.issued_at), parse_iso(&p.until)) else {
            return Err(bad("Лицензия заполнена неверно"));
        };
        if p.v != 1 || p.pcs < 1 {
            return Err(bad("Лицензия заполнена неверно"));
        }
        Ok(Held { app: p.app, stored, issued_at, until, pcs: p.pcs, plan: p.state })
    }

    /// Принять лицензию с сайта; `app` — номер приложения, под которым касса подключена. Возвращает запись для базы
    pub fn apply(&mut self, now: i64, payload: &str, signature: &str, app: Option<i64>) -> Result<String> {
        let stored = Stored { payload: payload.to_owned(), signature: signature.to_owned(), fetched_at: now, max_seen: now };
        let mut held = self.read(stored)?;
        if app.is_some_and(|a| a != held.app) {
            return Err(bad("Лицензия выдана другому приложению"));
        }
        // Время выдачи подписано сайтом — ему верим больше, чем часам кассы: они могли однажды уйти на годы вперёд.
        // Повтор той же лицензии «виденное» время не отматывает
        // Сравниваем только со своей прежней: кассу могли подключить к другому бизнесу
        held.stored.max_seen = match self.held.as_ref().filter(|old| old.app == held.app) {
            Some(old) if held.issued_at < old.issued_at => return Err(Error::hall(Code::LicenseOld, "Это более старая лицензия, чем уже принятая")),
            Some(old) if held.issued_at == old.issued_at => now.max(old.stored.max_seen),
            _ => held.issued_at,
        };
        let raw = write(&held.stored);
        (self.held, self.broken) = (Some(held), false);
        Ok(raw)
    }

    /// Сайт, к которому подключена касса, лицензий не выдаёт: прежняя не должна однажды её запереть
    pub fn clear(&mut self) {
        (self.held, self.broken) = (None, false);
    }

    /// Прошла минута — запомнить, до какого времени дошли часы. Возвращает запись для базы, если её пора обновить
    pub fn touch(&mut self, now: i64) -> Option<String> {
        let held = self.held.as_mut().filter(|h| now > h.stored.max_seen + TOUCH)?;
        held.stored.max_seen = now;
        Some(write(&held.stored))
    }

    /// `linked` — касса подключена к сайту. Отключили — продлевать лицензию некому, но она доживает свою неделю (решение владельца
    /// 23.12): подключили обратно — касса и не заметит
    pub fn status(&self, now: i64, linked: bool) -> LicenseStatus {
        let none = |state, message: &str| LicenseStatus { state, pcs: None, until: None, plan: None, message: message.to_owned() };
        if !self.enabled() {
            return none(LicenseState::Off, "Проверка лицензии не включена: касса работает без ограничений.");
        }
        let Some(h) = &self.held else {
            return none(
                LicenseState::None,
                if self.broken {
                    "Сохранённая лицензия не прошла проверку подписи — получите новую: подключите кассу к сайту."
                } else {
                    "Лицензия ещё не получена — касса получит её при обмене с сайтом."
                },
            );
        };
        let left = h.until - now.max(h.stored.max_seen);
        let days = left.div_euclid(DAY) + i64::from(left % DAY > 0);
        let (state, message) = if left < 0 {
            let why = if h.plan == "expired" {
                "Подписка бизнеса на сайте закончилась: новые сессии не продаются. Продлите подписку — идущие сессии не прерываются."
            } else if !linked {
                "Касса отключена от сайта больше недели: новые сессии не продаются. Подключите её — и продажа сразу включится. Идущие сессии не прерываются."
            } else {
                "Лицензия не продлевалась больше недели (нет связи с сайтом): новые сессии не продаются. Проверьте интернет — идущие сессии не прерываются."
            };
            (LicenseState::Expired, why.to_owned())
        } else if !linked {
            (
                LicenseState::Warn,
                format!("Касса отключена от сайта: новые сессии продаются ещё {days} дн. Подключите её обратно — всё продолжится без перерыва."),
            )
        } else if left <= WARN {
            (LicenseState::Warn, format!("Лицензия не продлевается: осталось {days} дн. Проверьте связь с сайтом, иначе новые сессии перестанут продаваться."))
        } else {
            let plan = if h.plan == "free" { String::new() } else { format!(" (подписка: {})", h.plan) };
            (LicenseState::Ok, format!("Лицензия действует{plan}, компьютеров по лицензии: {}.", h.pcs))
        };
        LicenseStatus { state, pcs: Some(h.pcs), until: Some(h.until), plan: Some(h.plan.clone()), message }
    }

    /// Новые сессии продавать можно? Идущих это не касается
    pub fn can_sell(&self, now: i64, linked: bool) -> Result<()> {
        let st = self.status(now, linked);
        if st.state == LicenseState::Expired { Err(Error::hall(Code::LicenseExpired, st.message)) } else { Ok(()) }
    }

    /// Сколько компьютеров можно завести; пусто — сколько угодно
    pub fn room(&self, now: i64, linked: bool) -> Option<i64> {
        let st = self.status(now, linked);
        st.pcs.filter(|_| matches!(st.state, LicenseState::Ok | LicenseState::Warn))
    }
}

fn write(s: &Stored) -> String {
    serde_json::json!(s).to_string()
}
