//! Настройки зала, которые видят компьютеры: ПИН выхода, снимки экрана, уборка после гостя, запуск только из списка, звук,
//! и вызов администратора.

use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::Sha256;

use super::ids::PcId;
use super::pcs::{every, pc};
use super::rules::save;
use super::{About, By, Hall, all, cut, log, new_ext_id, one, run, trim};
use crate::db::Tx;
use crate::errors::{Code, Error, Result};
use crate::protocol::{Cleanup, ExitPin, UpdateOffer};

/// Сколько экран гостя показывает «администратор идёт»
const COMING_MS: i64 = 15_000;
const EXIT_PIN_ITER: u32 = 200_000;

/// Запуск только из списка: игры, их лаунчеры и разрешённые пути
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppsControl {
    pub allow_only: bool,
    pub allowed_apps: Vec<String>,
}

/// Простые переключатели. У каждого своё «обычное» положение: в базе лежит только отличие от него
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Switch {
    /// Компьютерам можно подключаться по Wi-Fi. Обычно нет: в зале с телефонами он обрывается
    Wifi,
    /// Снимки экрана из кассы. Обычно нет: это экран гостя
    Screenshots,
    /// После гостя выходить из игровых аккаунтов. Обычно да: иначе следующий попадёт в чужой, с картой
    CleanupAccounts,
    /// После гостя закрывать программы. Обычно да
    CleanupApps,
}

impl Switch {
    /// Ключ в базе, что там лежит при отличии от обычного и вид записи в журнале
    fn parts(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::Wifi => ("wifiAllowed", "1", "network.wifi"),
            Self::Screenshots => ("screenshots", "1", "screenshots.allow"),
            Self::CleanupAccounts => ("cleanupAccounts", "0", "cleanup.accounts"),
            Self::CleanupApps => ("cleanupApps", "0", "cleanup.apps"),
        }
    }
}

/// Настройка-строка
pub(super) fn flag(c: &Connection, key: &str) -> Result<Option<String>> {
    one(c, "SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
}

pub(super) fn put(c: &Tx, key: &str, value: Option<&str>) -> Result<()> {
    match value {
        Some(v) => run(c, "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", (key, v))?,
        None => run(c, "DELETE FROM settings WHERE key = ?1", [key])?,
    };
    Ok(())
}

pub(super) fn exit_pin(c: &Connection) -> Result<Option<ExitPin>> {
    Ok(flag(c, "exitPin")?.and_then(|v| serde_json::from_str(&v).ok()))
}

/// Что убирать после гостя
pub(super) fn cleanup(c: &Connection) -> Result<Cleanup> {
    Ok(Cleanup { accounts: flag(c, "cleanupAccounts")?.as_deref() != Some("0"), apps: flag(c, "cleanupApps")?.as_deref() != Some("0") })
}

impl Hall {
    pub fn set_switch(&mut self, by: By, what: Switch, on: bool) -> Result<()> {
        self.write(|c| {
            let (key, differs, kind) = what.parts();
            put(c, key, Some(differs).filter(|v| on == (*v == "1")))?;
            log(c, by, kind, About::default(), &json!({ "on": on }))?;
            // Запрет Wi-Fi никого не отключает (у гостя может идти игра): он действует со следующего подключения
            Ok(((), if what == Switch::Wifi { vec![] } else { every(c)? }))
        })
    }

    pub fn cleanup(&self) -> Result<Cleanup> {
        cleanup(self.read())
    }

    pub fn wifi_allowed(&self) -> Result<bool> {
        Ok(flag(self.read(), "wifiAllowed")?.as_deref() == Some("1"))
    }

    pub fn screenshots_allowed(&self) -> Result<bool> {
        Ok(flag(self.read(), "screenshots")?.as_deref() == Some("1"))
    }

    /// ПИН выхода из программы на ПК; пусто — убрать. На каждом ПК лежит проверочная запись, поэтому короткий ПИН нельзя
    pub fn set_exit_pin(&mut self, by: By, pin: Option<&str>) -> Result<()> {
        self.write(|c| {
            if let Some(pin) = pin {
                if !(6..=8).contains(&pin.len()) || !pin.bytes().all(|b| b.is_ascii_digit()) {
                    return Err(Error::hall(Code::Validation, "ПИН выхода — от 6 до 8 цифр"));
                }
                let mut salt = [0u8; 16];
                OsRng.fill_bytes(&mut salt);
                let mut hash = [0u8; 32];
                pbkdf2::pbkdf2_hmac::<Sha256>(pin.as_bytes(), &salt, EXIT_PIN_ITER, &mut hash);
                save(c, "exitPin", &json!(ExitPin { salt: STANDARD.encode(salt), hash: STANDARD.encode(hash), iter: EXIT_PIN_ITER.into() }))?;
            } else {
                put(c, "exitPin", None)?;
            }
            log(c, by, if pin.is_some() { "exit_pin.set" } else { "exit_pin.remove" }, About::default(), &json!({}))?;
            Ok(((), every(c)?))
        })
    }

    pub fn set_apps_control(&mut self, by: By, next: &AppsControl) -> Result<AppsControl> {
        self.write(|c| {
            let mut allowed_apps: Vec<String> = Vec::new();
            for path in &next.allowed_apps {
                let path = trim(path).trim_end_matches(['\\', '/']);
                if path.is_empty() || allowed_apps.iter().any(|p| p == path) {
                    continue;
                }
                if !is_full_path(path) {
                    return Err(Error::hall(Code::Validation, format!("Полный путь к программе или папке: «{path}»")));
                }
                allowed_apps.push(path.to_owned());
            }
            allowed_apps.truncate(200);
            let next = AppsControl { allow_only: next.allow_only, allowed_apps };
            save(c, "appsControl", &json!(next))?;
            log(c, by, "apps.control", About::default(), &json!(next))?;
            Ok((next, every(c)?))
        })
    }

    pub fn set_club_name(&mut self, name: &str) -> Result<()> {
        self.write(|c| {
            put(c, "clubName", Some(&cut(trim(name), 60)))?;
            Ok(((), every(c)?))
        })
    }

    /// Постоянный номер кассы: компьютер, потеряв её адрес, ищет в сети именно эту кассу
    pub fn hall_id(&mut self) -> Result<String> {
        self.write(|c| {
            if let Some(id) = flag(c, "hallId")? {
                return Ok((id, vec![]));
            }
            let id = new_ext_id();
            put(c, "hallId", Some(&id))?;
            Ok((id, vec![]))
        })
    }

    /// Выпуск программы ПК, который раздаём; пусто — не раздаём. Проверка подписи — у того, кто его выбрал
    pub fn offer_update(&mut self, release: Option<UpdateOffer>) -> Result<()> {
        self.release = release;
        self.write(|c| Ok(((), every(c)?)))
    }

    /// Выключить звук на компьютере до конца идущей сессии: у следующего гостя он обычный
    pub fn set_muted(&mut self, by: By, id: PcId, on: bool) -> Result<()> {
        let session = self.write(|c| {
            pc(c, id)?;
            let session: Option<String> = one(c, "SELECT ext_id FROM sessions WHERE pc_id = ?1 AND status IN ('active', 'paused')", [id], |r| r.get(0))?;
            if on && session.is_none() {
                return Err(Error::hall(Code::NoSession, "Звук выключают у идущей сессии: компьютер свободен"));
            }
            log(c, by, if on { "pc.mute" } else { "pc.unmute" }, About { pc: Some(id), session: None }, &json!({}))?;
            Ok((session, vec![id]))
        })?;
        match session.filter(|_| on) {
            Some(s) => self.muted.insert(id, s),
            None => self.muted.remove(&id),
        };
        Ok(())
    }

    /// Гость зовёт администратора. Повторное нажатие, пока не ответили, ничего не меняет
    pub fn call_admin(&mut self, now: i64, id: PcId) -> Result<()> {
        self.write(|c| {
            let n = run(c, "UPDATE pcs SET call_at = ?1, call_ack_at = NULL WHERE id = ?2 AND removed_at IS NULL AND call_at IS NULL", (now, id))?;
            if n == 0 {
                return Ok(((), vec![]));
            }
            log(c, By { now, operator: "" }, "pc.call", About { pc: Some(id), session: None }, &json!({}))?;
            Ok(((), vec![id]))
        })
    }

    /// Кассир нажал «Иду»: гость видит это несколько секунд
    pub fn answer_call(&mut self, by: By, id: PcId) -> Result<()> {
        self.write(|c| {
            pc(c, id)?;
            run(c, "UPDATE pcs SET call_at = NULL, call_ack_at = ?1 WHERE id = ?2", (by.now, id))?;
            log(c, by, "pc.call.ack", About { pc: Some(id), session: None }, &json!({}))?;
            Ok(((), vec![id]))
        })
    }

    /// «Администратор идёт» гаснет само
    pub(super) fn clear_coming(&mut self, now: i64) -> Result<()> {
        self.write(|c| {
            let sql = "UPDATE pcs SET call_ack_at = NULL WHERE call_ack_at <= ?1 RETURNING id, removed_at IS NULL";
            let stale: Vec<(PcId, bool)> = all(c, sql, [now - COMING_MS], |r| Ok((r.get(0)?, r.get(1)?)))?;
            // У компьютера, который успели убрать из зала, экрана уже нет
            Ok(((), stale.into_iter().filter(|x| x.1).map(|x| x.0).collect()))
        })
    }
}

/// `C:\…`
pub(super) fn is_full_path(p: &str) -> bool {
    matches!(p.as_bytes(), [disk, b':', b'\\', ..] if disk.is_ascii_alphabetic())
}
