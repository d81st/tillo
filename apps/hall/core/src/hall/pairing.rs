//! Как компьютер становится компьютером зала: одноразовый код → постоянный ключ. В базе лежат только хеши.

use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::ids::PcId;
use super::pcs::{insert, pc};
use super::rules::save;
use super::settings::{flag, put};
use super::{About, By, Hall, cut, log, one, run, trim};
use crate::billing::MINUTE;
use crate::db::Tx;
use crate::errors::{Code, Error, Result};

const CODE_MS: i64 = 10 * MINUTE;
/// Общий код зала — час: за это время программу ставят на компьютеры по очереди
const ENROLL_MS: i64 = 60 * MINUTE;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairCode {
    pub code: String,
    pub expires_at: i64,
}

/// Один код на весь зал: компьютеры, введя его, заводятся в кассе сами
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Enrollment {
    pub code: String,
    pub until: i64,
    pub zone: String,
    /// Сколько компьютеров уже завелось
    pub added: i64,
}

/// Выданный компьютеру ключ — показывается один раз
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Paired {
    pub pc_id: PcId,
    pub key: String,
    pub name: String,
}

pub(super) fn hash(s: &str) -> String {
    Sha256::digest(s).iter().map(|b| format!("{b:02x}")).collect()
}

/// Шесть случайных цифр; лишние значения отбрасываются, чтобы все коды были равновероятны
fn six_digits() -> String {
    loop {
        let n = OsRng.next_u32();
        if n < 4_294_000_000 {
            return format!("{:06}", n % 1_000_000);
        }
    }
}

/// Код, которого сейчас нет ни у одного компьютера
fn free_code(c: &Connection) -> Result<String> {
    for _ in 0..20 {
        let code = six_digits();
        if one(c, "SELECT 1 FROM pcs WHERE pair_code_hash = ?1", [hash(&code)], |_| Ok(()))?.is_none() {
            return Ok(code);
        }
    }
    Err(Error::hall(Code::CodeBusy, "Не удалось выдать код — попробуйте ещё раз"))
}

/// Новый код компьютера. Прежний ключ действует, пока новым кодом не воспользовались
pub(super) fn new_code(c: &Tx, now: i64, id: PcId) -> Result<PairCode> {
    let (code, expires_at) = (free_code(c)?, now + CODE_MS);
    run(c, "UPDATE pcs SET pair_code_hash = ?1, pair_expires = ?2 WHERE id = ?3", (hash(&code), expires_at, id))?;
    Ok(PairCode { code, expires_at })
}

fn enrollment(c: &Connection, now: i64) -> Result<Option<Enrollment>> {
    Ok(flag(c, "enroll")?.and_then(|v| serde_json::from_str(&v).ok()).filter(|e: &Enrollment| e.until > now))
}

/// Компьютер по общему коду: уже заведённый с этим именем машины, но без ключа, или новый. Свой ключ есть — отказ: такой
/// переподключают его собственным кодом
fn enroll(c: &Tx, now: i64, e: &Enrollment, machine: &str, room: Option<i64>) -> Result<Option<PcId>> {
    let known =
        one(c, "SELECT id, key_hash IS NOT NULL FROM pcs WHERE machine = ?1 AND removed_at IS NULL", [cut(machine, 100)], |r| Ok((r.get(0)?, r.get(1)?)))?;
    if let Some((id, has_key)) = known {
        return Ok(if has_key { None } else { Some(id) });
    }
    let base = cut(trim(machine.split('·').next().unwrap_or("")), 40);
    let base = if base.is_empty() { "ПК".to_owned() } else { base };
    let taken = |name: &str| Ok::<_, Error>(one(c, "SELECT 1 FROM pcs WHERE name = ?1 AND removed_at IS NULL", [name], |_| Ok(()))?.is_some());
    let mut name = base.clone();
    let mut n = 2;
    while taken(&name)? {
        name = format!("{base} {n}");
        n += 1;
    }
    let by = By { now, operator: "" };
    match insert(c, by, &name, &e.zone, "", room) {
        Ok(id) => Ok(Some(id)),
        Err(Error::Hall { code, .. }) => {
            log(c, by, "pc.enroll_refused", About::default(), &json!({ "name": name, "reason": code }))?;
            Ok(None)
        }
        Err(other) => Err(other),
    }
}

impl Hall {
    pub fn new_pair_code(&mut self, now: i64, id: PcId) -> Result<PairCode> {
        self.write(|c| {
            pc(c, id)?;
            Ok((new_code(c, now, id)?, vec![]))
        })
    }

    /// Включить общий код (повторно — новый)
    pub fn start_enrollment(&mut self, by: By, zone: &str) -> Result<Enrollment> {
        self.write(|c| {
            let e = Enrollment { code: free_code(c)?, until: by.now + ENROLL_MS, zone: cut(trim(zone), 40), added: 0 };
            save(c, "enroll", &json!(e))?;
            log(c, by, "pc.enroll_start", About::default(), &json!({ "zone": e.zone }))?;
            Ok((e, vec![]))
        })
    }

    pub fn stop_enrollment(&mut self, by: By) -> Result<()> {
        self.write(|c| {
            put(c, "enroll", None)?;
            log(c, by, "pc.enroll_stop", About::default(), &json!({}))?;
            Ok(((), vec![]))
        })
    }

    pub fn enrollment(&self, now: i64) -> Result<Option<Enrollment>> {
        enrollment(self.read(), now)
    }

    /// Программа ввела код: код сгорает, прежний ключ этого компьютера перестаёт действовать. Не подошёл — пусто
    pub fn claim_code(&mut self, now: i64, code: &str, machine: &str, version: &str) -> Result<Option<Paired>> {
        let room = self.room(now);
        self.write(|c| {
            let own = "SELECT id FROM pcs WHERE pair_code_hash = ?1 AND pair_expires > ?2 AND removed_at IS NULL";
            let id = if let Some(id) = one(c, own, (hash(code), now), |r| r.get(0))? {
                id
            } else {
                let Some(e) = enrollment(c, now)?.filter(|e| e.code == code) else { return Ok((None, vec![])) };
                let Some(id) = enroll(c, now, &e, machine, room)? else { return Ok((None, vec![])) };
                save(c, "enroll", &json!(Enrollment { added: e.added + 1, ..e }))?;
                id
            };
            let mut key = [0u8; 32];
            OsRng.fill_bytes(&mut key);
            let key = URL_SAFE_NO_PAD.encode(key);
            run(
                c,
                "UPDATE pcs SET key_hash = ?1, pair_code_hash = NULL, pair_expires = NULL, paired_at = ?2, machine = ?3, version = ?4,
                 hardware = NULL, hardware_at = NULL, hardware_was = NULL WHERE id = ?5",
                (hash(&key), now, cut(machine, 100), cut(version, 40), id),
            )?;
            log(c, By { now, operator: "" }, "pc.pair", About { pc: Some(id), session: None }, &json!({ "machine": machine }))?;
            Ok((Some(Paired { pc_id: id, key, name: pc(c, id)?.name }), vec![]))
        })
    }

    /// Компьютер по ключу
    pub fn pc_by_key(&self, key: &str) -> Result<Option<(PcId, String)>> {
        one(self.read(), "SELECT id, name FROM pcs WHERE key_hash = ?1 AND removed_at IS NULL", [hash(key)], |r| Ok((r.get(0)?, r.get(1)?)))
    }

    /// Компьютер подключился: что за машина и какая на ней версия программы. Обрыв связи на этом закончился
    pub fn pc_connected(&mut self, now: i64, id: PcId, machine: &str, version: &str) -> Result<()> {
        self.write(|c| {
            if !version.is_empty() {
                run(c, "UPDATE pcs SET machine = ?1, version = ?2 WHERE id = ?3", (cut(machine, 100), cut(version, 40), id))?;
            }
            super::links::back(c, now, id)?;
            Ok(((), vec![]))
        })
    }

    /// Запись в журнал о компьютере, сделанная не кассиром: закрыта программа, пришёл клон диска, перебирают коды
    pub fn note_pc(&mut self, by: By, kind: &'static str, id: Option<PcId>, data: &Value) -> Result<()> {
        self.write(|c| {
            log(c, by, kind, About { pc: id, session: None }, data)?;
            Ok(((), vec![]))
        })
    }
}
