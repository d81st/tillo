//! Сообщения «касса ↔ программа на игровом ПК» — тот же договор, что в `apps/hall/src/protocol.ts` и
//! `contracts/hall-pc.json`. Касса присылает не команды, а желаемое состояние компьютера целиком ([`PcState`]).
//!
//! Разбор — такой же строгий, как у zod в TypeScript: лишние поля не мешают, а неверный тип, `null` там, где его не
//! ждут, и слишком длинный текст — «непонятное сообщение».

use serde::{Deserialize, Serialize};

use crate::protocol::check::{absent, int, int_in, int_opt, ints, list, text, text_opt, trimmed};

pub const PROTOCOL_VERSION: i64 = 1;
/// Снимок экрана в base64 — не больше; остальные сообщения короткие
pub const SHOT_MAX: usize = 1_000_000;

/// Коды закрытия соединения
pub mod close {
    /// Этот же компьютер подключился ещё раз — старое соединение закрывается
    pub const REPLACED: u16 = 4001;
    /// Ключ отозван или компьютер убрали из зала
    pub const REVOKED: u16 = 4003;
    /// Неверный код или ключ, непонятное сообщение
    pub const REJECTED: u16 = 4004;
}

/* ============================== Компьютер → касса ============================== */

/// Через что компьютер связан с кассой; старые программы не присылают
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NetKind {
    Cable,
    Wifi,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GameKind {
    Steam,
    Epic,
    Exe,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateStage {
    /// Скачано и проверено, поставится при перезагрузке
    Staged,
    Failed,
    Current,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateReport {
    pub state: UpdateStage,
    #[serde(deserialize_with = "text::<_, 0, 20>")]
    pub version: String,
    /// Программа ПК шлёт `null`, когда ошибки нет
    #[serde(default, deserialize_with = "check::text_nullish::<_, 200>", skip_serializing_if = "Option::is_none")]
    pub error: Option<Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sound {
    pub muted: bool,
    #[serde(deserialize_with = "int_in::<_, 0, 100>")]
    pub volume: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ShotMime {
    #[serde(rename = "image/jpeg")]
    Jpeg,
    #[serde(rename = "image/png")]
    Png,
    #[serde(rename = "image/svg+xml")]
    Svg,
}

/// Игра, которую компьютер нашёл сам в Steam и Epic
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FoundGame {
    pub kind: GameKind,
    #[serde(deserialize_with = "text::<_, 0, 260>")]
    pub launch: String,
    #[serde(deserialize_with = "text::<_, 0, 120>")]
    pub name: String,
    #[serde(default, deserialize_with = "text::<_, 0, 260>")]
    pub args: String,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase", rename_all_fields = "camelCase")]
pub enum FromPc {
    /// Первое подключение: код из кассы меняется на постоянный ключ
    Pair {
        #[serde(deserialize_with = "check::pair_code")]
        code: String,
        #[serde(default, deserialize_with = "text::<_, 0, 100>")]
        machine: String,
        #[serde(default, deserialize_with = "text::<_, 0, 40>")]
        version: String,
        #[serde(default, deserialize_with = "absent", skip_serializing_if = "Option::is_none")]
        net: Option<NetKind>,
    },
    /// Каждое следующее подключение
    Hello {
        #[serde(deserialize_with = "text::<_, 20, 100>")]
        key: String,
        #[serde(default, deserialize_with = "text::<_, 0, 100>")]
        machine: String,
        #[serde(default, deserialize_with = "text::<_, 0, 40>")]
        version: String,
        #[serde(default, deserialize_with = "absent", skip_serializing_if = "Option::is_none")]
        net: Option<NetKind>,
    },
    /// Что на компьютере на самом деле. У `update` и `sound` «не прислал» (старая программа) и `null` (нечего
    /// сообщить, нет звукового устройства) — разное
    Status {
        locked: bool,
        #[serde(default)]
        session_id: Option<String>,
        #[serde(default, deserialize_with = "absent", skip_serializing_if = "Option::is_none")]
        update: Option<Option<UpdateReport>>,
        #[serde(default, deserialize_with = "absent", skip_serializing_if = "Option::is_none")]
        sound: Option<Option<Sound>>,
    },
    /// «Позвать администратора»
    Call {},
    Ack {
        #[serde(deserialize_with = "int")]
        id: i64,
        #[serde(default = "yes")]
        ok: bool,
        #[serde(default, deserialize_with = "text_opt::<_, 200>", skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// Гость садится сам: логин и ПИН своего аккаунта
    Login {
        #[serde(deserialize_with = "int")]
        id: i64,
        #[serde(deserialize_with = "trimmed::<_, 1, 30>")]
        login: String,
        #[serde(deserialize_with = "text::<_, 1, 20>")]
        pin: String,
        #[serde(default)]
        accept_rules: bool,
    },
    Logout {
        #[serde(deserialize_with = "int")]
        id: i64,
    },
    /// Гость пополняет баланс с экрана компьютера; в ответ — ссылка на оплату
    Topup {
        #[serde(deserialize_with = "int")]
        id: i64,
        #[serde(deserialize_with = "trimmed::<_, 1, 30>")]
        login: String,
        #[serde(deserialize_with = "text::<_, 1, 20>")]
        pin: String,
        #[serde(deserialize_with = "int_in::<_, 1000, 10_000_000>")]
        amount: i64,
    },
    /// Снимок экрана — ответ на `shot` кассы
    Shot {
        #[serde(deserialize_with = "int")]
        id: i64,
        ok: bool,
        #[serde(default, deserialize_with = "absent", skip_serializing_if = "Option::is_none")]
        mime: Option<ShotMime>,
        #[serde(default, deserialize_with = "text_opt::<_, SHOT_MAX>", skip_serializing_if = "Option::is_none")]
        data: Option<String>,
        #[serde(default, deserialize_with = "int_opt", skip_serializing_if = "Option::is_none")]
        width: Option<i64>,
        #[serde(default, deserialize_with = "int_opt", skip_serializing_if = "Option::is_none")]
        height: Option<i64>,
        #[serde(default, deserialize_with = "text_opt::<_, 200>", skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// Какие игры из списка кассы установлены и что компьютер нашёл сам
    Games {
        #[serde(deserialize_with = "ints::<_, 1000>")]
        installed: Vec<i64>,
        #[serde(deserialize_with = "list::<_, _, 500>")]
        found: Vec<FoundGame>,
    },
    /// Гость запустил игру; `at` — по часам кассы
    Launch {
        #[serde(deserialize_with = "int")]
        game_id: i64,
        #[serde(default, deserialize_with = "int_opt", skip_serializing_if = "Option::is_none")]
        at: Option<i64>,
    },
    /// Запуск только из списка: компьютер закрыл постороннюю программу
    Blocked {
        #[serde(deserialize_with = "text::<_, 0, 120>")]
        name: String,
        #[serde(deserialize_with = "text::<_, 0, 260>")]
        path: String,
    },
}

impl FromPc {
    /// `None` — непонятное сообщение. Сначала любое значение, потом поля: повтор ключа в JSON — не ошибка,
    /// действует последний, как в `JSON.parse`
    pub fn parse(raw: &str) -> Option<Self> {
        let v: serde_json::Value = serde_json::from_str(raw).ok()?;
        serde_json::from_value(v).ok()
    }
}

/* ============================== Касса → компьютер ============================== */

/// Без лимита: сколько наиграно (минут и сумов) — гость видит сумму на экране
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spent {
    pub minutes: i64,
    pub sum: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionState {
    /// Номер сессии в зале — он же уйдёт в облако
    pub id: String,
    pub guest: String,
    /// Когда время закончится (мс, часы сервера зала); `None` — без лимита
    pub ends_at: Option<i64>,
    /// Пауза: время стоит, экран закрыт; `remaining_ms` — сколько останется после продолжения
    pub paused: bool,
    pub remaining_ms: Option<i64>,
    /// Гость с аккаунтом может закончить сам — несыгранное вернётся на баланс
    pub account: bool,
    pub spent: Option<Spent>,
}

/// Проверочная запись ПИНа выхода (PBKDF2-SHA256) — сам ПИН на компьютер не уходит
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExitPin {
    pub salt: String,
    pub hash: String,
    pub iter: i64,
}

/// Очистка после гостя: `accounts` — выход из игровых аккаунтов, `apps` — закрыть запущенное за сессию
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cleanup {
    pub accounts: bool,
    pub apps: bool,
}

/// Готовая строка цены для экрана блокировки
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PriceLine {
    pub title: String,
    pub price: String,
}

/// Выпуск программы ПК, который касса просит поставить
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateOffer {
    pub version: String,
    pub size: i64,
    pub sha256: String,
    pub signature: String,
    pub auto: bool,
}

/// Бронь, которая держит свободный компьютер
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reservation {
    pub guest: String,
    pub from: i64,
    pub to: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CallState {
    #[serde(rename = "")]
    None,
    #[serde(rename = "wait")]
    Wait,
    #[serde(rename = "coming")]
    Coming,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Game {
    pub id: i64,
    pub name: String,
    pub category: String,
    pub kind: GameKind,
    pub launch: String,
    pub args: String,
}

/// Что должно быть на экране компьютера. Смысл полей — в `protocol.ts` (`pcStateSchema`)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PcState {
    pub club: String,
    pub pc_name: String,
    pub zone: String,
    pub locked: bool,
    pub service: bool,
    pub session: Option<SessionState>,
    pub exit_pin: Option<ExitPin>,
    pub cleanup: Cleanup,
    pub screenshots: bool,
    pub muted: bool,
    pub allow_only: bool,
    pub allowed_apps: Vec<String>,
    pub prices: Vec<PriceLine>,
    pub tz_offset_min: i64,
    pub update: Option<UpdateOffer>,
    pub reservation: Option<Reservation>,
    pub call: CallState,
    pub rules_text: String,
    pub login_idle_sec: i64,
    pub monitor_off_min: i64,
    pub games: Vec<Game>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PowerAction {
    Reboot,
    Shutdown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum ToPc {
    /// Ответ на `pair`: постоянный ключ
    Paired {
        key: String,
        pc_name: String,
    },
    /// Ответ на `hello`: время кассы (компьютер сверяет часы) и желаемое состояние
    Welcome {
        protocol: i64,
        server_time: i64,
        state: Box<PcState>,
        hall_id: String,
    },
    /// Желаемое состояние; компьютер отвечает `ack` с тем же номером
    State {
        id: i64,
        server_time: i64,
        state: Box<PcState>,
    },
    /// Без лимита: наигранное изменилось; ответа не ждём
    Spent {
        session_id: String,
        minutes: i64,
        sum: i64,
    },
    Message {
        id: i64,
        text: String,
    },
    Power {
        id: i64,
        action: PowerAction,
    },
    Volume {
        id: i64,
        level: i64,
    },
    Shot {
        id: i64,
    },
    /// Ответ на `login`, `logout` и `topup`
    Result {
        id: i64,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        code: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pay_url: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        amount: Option<i64>,
        /// `Some(None)` — ссылка без срока
        #[serde(default, deserialize_with = "absent", skip_serializing_if = "Option::is_none")]
        expires_at: Option<Option<i64>>,
    },
    Error {
        code: String,
        message: String,
    },
}

/// Проверки полей — как у zod: длина в символах Unicode, целое — и `5`, и `5.0`, `null` вместо «нет поля» не принимается
mod check {
    use serde::de::{Deserialize, Deserializer, Error, Visitor};

    /// Наибольшее целое, которое JavaScript хранит точно
    const SAFE: i64 = 9_007_199_254_740_991;

    struct IntVisitor;
    impl Visitor<'_> for IntVisitor {
        type Value = i64;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("целое число")
        }
        fn visit_i64<E: Error>(self, v: i64) -> Result<i64, E> {
            if v.abs_diff(0) <= SAFE.unsigned_abs() { Ok(v) } else { Err(E::custom("слишком большое число")) }
        }
        fn visit_u64<E: Error>(self, v: u64) -> Result<i64, E> {
            self.visit_i64(i64::try_from(v).map_err(E::custom)?)
        }
        #[expect(clippy::cast_possible_truncation, clippy::cast_precision_loss, reason = "проверено строкой выше: целое и в пределах SAFE")]
        fn visit_f64<E: Error>(self, v: f64) -> Result<i64, E> {
            if v.trunc() == v && v.abs() <= SAFE as f64 { Ok(v as i64) } else { Err(E::custom("не целое число")) }
        }
    }

    pub fn int<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        d.deserialize_any(IntVisitor)
    }

    pub fn int_in<'de, D: Deserializer<'de>, const MIN: i64, const MAX: i64>(d: D) -> Result<i64, D::Error> {
        let v = int(d)?;
        if (MIN..=MAX).contains(&v) { Ok(v) } else { Err(D::Error::custom("число вне пределов")) }
    }

    pub fn int_opt<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
        int(d).map(Some)
    }

    /// Целое как элемент списка
    struct Int(i64);
    impl<'de> Deserialize<'de> for Int {
        fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            int(d).map(Int)
        }
    }

    pub fn list<'de, D: Deserializer<'de>, T: Deserialize<'de>, const MAX: usize>(d: D) -> Result<Vec<T>, D::Error> {
        let v = Vec::<T>::deserialize(d)?;
        if v.len() <= MAX { Ok(v) } else { Err(D::Error::custom("слишком длинный список")) }
    }

    pub fn ints<'de, D: Deserializer<'de>, const MAX: usize>(d: D) -> Result<Vec<i64>, D::Error> {
        Ok(list::<D, Int, MAX>(d)?.into_iter().map(|x| x.0).collect())
    }

    fn fits<E: Error>(s: String, min: usize, max: usize) -> Result<String, E> {
        let n = s.chars().count();
        if n >= min && n <= max { Ok(s) } else { Err(E::custom("длина текста")) }
    }

    pub fn text<'de, D: Deserializer<'de>, const MIN: usize, const MAX: usize>(d: D) -> Result<String, D::Error> {
        fits(String::deserialize(d)?, MIN, MAX)
    }

    pub fn text_opt<'de, D: Deserializer<'de>, const MAX: usize>(d: D) -> Result<Option<String>, D::Error> {
        text::<D, 0, MAX>(d).map(Some)
    }

    pub fn text_nullish<'de, D: Deserializer<'de>, const MAX: usize>(d: D) -> Result<Option<Option<String>>, D::Error> {
        Option::<String>::deserialize(d)?.map(|s| fits(s, 0, MAX)).transpose().map(Some)
    }

    /// Пробелы по краям — как `String.trim` в JavaScript: с меткой порядка байтов, но без U+0085
    pub fn trimmed<'de, D: Deserializer<'de>, const MIN: usize, const MAX: usize>(d: D) -> Result<String, D::Error> {
        let s = String::deserialize(d)?;
        fits(s.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')).to_owned(), MIN, MAX)
    }

    pub fn pair_code<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
        let s = String::deserialize(d)?;
        if s.len() == 6 && s.bytes().all(|b| b.is_ascii_digit()) { Ok(s) } else { Err(D::Error::custom("нужны шесть цифр")) }
    }

    /// Поле может отсутствовать, но если пришло — разбирается по-настоящему (для `Option<Option<T>>` `null` — это значение)
    pub fn absent<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
        T::deserialize(d).map(Some)
    }
}
