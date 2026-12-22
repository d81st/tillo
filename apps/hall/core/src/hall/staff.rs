//! Сотрудники кассы: в локальной сети клуба сидят гости, поэтому без входа касса не отдаёт и не принимает ничего.

use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::{Connection, Params, Row};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use super::passwords::{Answer, Question};
use super::rules::{load, save};
use super::{About, By, Hall, all, cut, log, one, passwords, run, trim};
use crate::errors::{Error, Result};

const TOKEN_MS: i64 = 16 * 3_600_000;
const MAX_FAILED: i64 = 5;
const LOCK_MS: i64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    Operator,
}

impl Role {
    fn name(self) -> &'static str {
        match self {
            Self::Admin => "admin",
            Self::Operator => "operator",
        }
    }
}

/// Права кассира; администратор может всё
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[expect(clippy::struct_excessive_bools, reason = "это и есть список прав: каждое включают отдельно")]
pub struct Rights {
    /// Видит выручку; без права сдаёт смену, пересчитывая наличные «вслепую»
    pub revenue: bool,
    pub payout: bool,
    pub free: bool,
    pub fine: bool,
    pub credit: bool,
    pub collect: bool,
}

impl Default for Rights {
    fn default() -> Self {
        Self { revenue: false, payout: true, free: false, fine: false, credit: false, collect: false }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StaffView {
    pub id: i64,
    pub login: String,
    pub name: String,
    pub role: Role,
    pub active: bool,
    /// С сайта Tillo: имя, роль и пароль меняются там
    pub cloud: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewStaff {
    pub login: String,
    pub name: String,
    pub password: String,
    pub role: Role,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct StaffEdit {
    pub name: Option<String>,
    pub role: Option<Role>,
    pub active: Option<bool>,
    pub password: Option<String>,
}

/// Сотрудник, как его описывает сайт; `version` меняется там вместе с паролем, ролью и доступом
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteStaff {
    pub user_id: i64,
    pub login: String,
    pub name: String,
    pub role: Role,
    pub version: String,
}

/// Удачный вход: ключ отдаётся один раз, в базе остаётся его хеш
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entered {
    pub token: String,
    pub staff: StaffView,
}

/// Как войти этим логином
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LoginKind {
    Local,
    Cloud,
    None,
}

struct Staff {
    view: StaffView,
    password: String,
    failed: i64,
    locked_until: Option<i64>,
    user_id: Option<i64>,
    version: Option<String>,
}

fn from_row(r: &Row) -> rusqlite::Result<Staff> {
    let user_id: Option<i64> = r.get("cloud_user_id")?;
    let role: String = r.get("role")?;
    Ok(Staff {
        view: StaffView {
            id: r.get("id")?,
            login: r.get("login")?,
            name: r.get("name")?,
            role: if role == "admin" { Role::Admin } else { Role::Operator },
            active: r.get("active")?,
            cloud: user_id.is_some(),
        },
        password: r.get("password_hash")?,
        failed: r.get("failed")?,
        locked_until: r.get("locked_until")?,
        user_id,
        version: r.get("cloud_version")?,
    })
}

fn find(c: &Connection, tail: &str, p: impl Params) -> Result<Option<Staff>> {
    one(c, &format!("SELECT * FROM staff {tail}"), p, from_row)
}

fn by_id(c: &Connection, id: i64) -> Result<Staff> {
    find(c, "WHERE id = ?1", [id])?.ok_or_else(|| Error::hall("NOT_FOUND", "Сотрудник не найден"))
}

fn lower(login: &str) -> String {
    trim(login).to_lowercase()
}

fn sha(token: &str) -> String {
    Sha256::digest(token).iter().map(|b| format!("{b:02x}")).collect()
}

fn check_name(name: &str) -> Result<String> {
    let name = trim(name);
    if name.is_empty() { Err(Error::hall("VALIDATION", "Укажите имя сотрудника")) } else { Ok(cut(name, 60)) }
}

fn check_password(p: &str) -> Result<()> {
    if p.encode_utf16().count() < 6 { Err(Error::hall("VALIDATION", "Пароль — минимум 6 символов")) } else { Ok(()) }
}

/// Вышел со всех устройств
fn forget(c: &Connection, id: i64) -> Result<()> {
    run(c, "DELETE FROM staff_tokens WHERE staff_id = ?1", [id])?;
    Ok(())
}

/// Проверка пароля. Счётчик неверных записывается и при отказе, поэтому отказ — внутри `Ok`
fn enter(c: &Connection, now: i64, answer: &Answer) -> Result<Result<Entered>> {
    let bad = || Error::hall("BAD_CREDENTIALS", "Неверный логин или пароль");
    let Some(id) = answer.who else { return Ok(Err(bad())) };
    let s = by_id(c, id)?;
    if s.locked_until.is_some_and(|t| t > now) {
        return Ok(Err(Error::hall("LOCKED", "Слишком много неверных паролей — подождите минуту")));
    }
    let set = |failed: i64, until: Option<i64>| run(c, "UPDATE staff SET failed = ?1, locked_until = ?2 WHERE id = ?3", (failed, until, s.view.id));
    if !s.view.active || !answer.fits(Some(&s.password)) {
        if s.failed + 1 >= MAX_FAILED {
            set(0, Some(now + LOCK_MS))?;
            // Пять неверных паролей подряд — возможно, подбирают
            log(c, By { now, operator: "" }, "staff.locked", About::default(), &json!({ "name": s.view.name, "login": s.view.login }))?;
        } else {
            set(s.failed + 1, None)?;
        }
        return Ok(Err(bad()));
    }
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    let token = URL_SAFE_NO_PAD.encode(key);
    set(0, None)?;
    run(c, "DELETE FROM staff_tokens WHERE expires_at <= ?1", [now])?;
    run(c, "INSERT INTO staff_tokens (token_hash, staff_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)", (sha(&token), s.view.id, now, now + TOKEN_MS))?;
    Ok(Ok(Entered { token, staff: s.view }))
}

impl Hall {
    /// Сотрудников ещё нет — касса показывает первую настройку
    pub fn no_staff(&self) -> Result<bool> {
        Ok(one(self.read(), "SELECT 1 FROM staff LIMIT 1", [], |_| Ok(()))?.is_none())
    }

    pub fn staff(&self) -> Result<Vec<StaffView>> {
        all(self.read(), "SELECT * FROM staff ORDER BY active DESC, id", [], |r| Ok(from_row(r)?.view))
    }

    pub fn add_staff(&mut self, by: By, p: &NewStaff) -> Result<StaffView> {
        self.write(|c| {
            let login = lower(&p.login);
            if !(3..=30).contains(&login.len()) || !login.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b)) {
                return Err(Error::hall("VALIDATION", "Логин — от 3 символов: латиница, цифры и _ . -"));
            }
            let name = check_name(&p.name)?;
            check_password(&p.password)?;
            if find(c, "WHERE login = ?1", [&login])?.is_some() {
                return Err(Error::hall("DUPLICATE", "Такой логин уже есть"));
            }
            run(
                c,
                "INSERT INTO staff (login, name, password_hash, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                (&login, &name, passwords::hash(&p.password)?, p.role.name(), by.now),
            )?;
            let id = c.last_insert_rowid();
            log(c, by, "staff.add", About::default(), &json!({ "name": name, "login": login, "role": p.role }))?;
            Ok((by_id(c, id)?.view, vec![]))
        })
    }

    /// Имя, роль, доступ и пароль. Отключённый и сменивший пароль выходят со всех устройств
    pub fn edit_staff(&mut self, by: By, id: i64, p: &StaffEdit) -> Result<StaffView> {
        self.write(|c| {
            let cur = by_id(c, id)?;
            if cur.view.cloud {
                return Err(Error::hall("CLOUD_STAFF", "Сотрудник с сайта Tillo: имя, роль, доступ и пароль меняются на сайте"));
            }
            let (role, active) = (p.role.unwrap_or(cur.view.role), p.active.unwrap_or(cur.view.active));
            // Администраторы с сайта не в счёт: отключат кассу от сайта — и в неё не войдёт никто
            if cur.view.role == Role::Admin && cur.view.active && (role != Role::Admin || !active) {
                let other = "SELECT 1 FROM staff WHERE role = 'admin' AND active = 1 AND cloud_user_id IS NULL AND id <> ?1";
                if one(c, other, [id], |_| Ok(()))?.is_none() {
                    return Err(Error::hall("LAST_ADMIN", "Это единственный администратор самой кассы — администраторы с сайта его не заменят"));
                }
            }
            p.password.as_deref().map_or(Ok(()), check_password)?;
            let name = check_name(p.name.as_deref().unwrap_or(&cur.view.name))?;
            let password = p.password.as_deref().map_or_else(|| Ok(cur.password), passwords::hash)?;
            run(
                c,
                "UPDATE staff SET name = ?1, role = ?2, active = ?3, password_hash = ?4, failed = 0, locked_until = NULL WHERE id = ?5",
                (&name, role.name(), active, password, id),
            )?;
            if !active || p.password.is_some() {
                forget(c, id)?;
            }
            let data = json!({
                "name": name, "was": cur.view.name, "role": role, "wasRole": cur.view.role, "active": active, "wasActive": cur.view.active, "password": p.password.is_some(),
            });
            log(c, by, "staff.update", About::default(), &data)?;
            Ok((by_id(c, id)?.view, vec![]))
        })
    }

    /// Чем закрыт вход сотрудника — чтобы проверить пароль в стороне от зала
    pub fn staff_question(&self, now: i64, login: &str) -> Result<Question> {
        let s = find(self.read(), "WHERE login = ?1", [lower(login)])?;
        let stored = s.as_ref().filter(|s| s.view.active && s.locked_until.is_none_or(|t| t <= now)).map(|s| s.password.clone());
        Ok(Question { who: s.map(|s| s.view.id), stored })
    }

    pub fn enter(&mut self, now: i64, answer: &Answer) -> Result<Entered> {
        self.write(|c| Ok((enter(c, now, answer)?, vec![])))?
    }

    /// Кто вошёл с этим ключом
    pub fn who(&self, now: i64, token: &str) -> Result<Option<StaffView>> {
        if !(20..=100).contains(&token.len()) {
            return Ok(None);
        }
        let sql = "SELECT s.* FROM staff_tokens t JOIN staff s ON s.id = t.staff_id WHERE t.token_hash = ?1 AND t.expires_at > ?2 AND s.active = 1";
        Ok(one(self.read(), sql, (sha(token), now), from_row)?.map(|s| s.view))
    }

    pub fn leave(&mut self, token: &str) -> Result<()> {
        self.write(|c| {
            run(c, "DELETE FROM staff_tokens WHERE token_hash = ?1", [sha(token)])?;
            Ok(((), vec![]))
        })
    }

    /// Свой сотрудник, с сайта или такого нет; вторым — войдёт ли сотрудник сайта без интернета
    pub fn login_kind(&self, login: &str) -> Result<(LoginKind, bool)> {
        Ok(match find(self.read(), "WHERE login = ?1", [lower(login)])? {
            None => (LoginKind::None, false),
            Some(s) if s.view.cloud => (LoginKind::Cloud, s.view.active && !s.password.is_empty()),
            Some(_) => (LoginKind::Local, false),
        })
    }

    /// Сайт подтвердил логин и пароль: сотрудник появляется в кассе и дальше войдёт и без интернета
    pub fn save_site_staff(&mut self, now: i64, u: &SiteStaff, password: &str) -> Result<()> {
        self.write(|c| {
            let login = lower(&u.login);
            if let Some(clash) = find(c, "WHERE login = ?1 AND (cloud_user_id IS NULL OR cloud_user_id <> ?2)", (&login, u.user_id))? {
                if !clash.view.cloud {
                    return Err(Error::hall("DUPLICATE", "Такой логин уже есть у сотрудника кассы"));
                }
                // Логин когда-то был у другого сотрудника сайта — тот уходит из кассы
                let free = cut(&format!("{}~{}", clash.view.login, clash.view.id), 40);
                run(c, "UPDATE staff SET login = ?1, active = 0, password_hash = '' WHERE id = ?2", (free, clash.view.id))?;
                forget(c, clash.view.id)?;
            }
            let (name, hash) = (cut(&u.name, 60), passwords::hash(password)?);
            let n = run(
                c,
                "UPDATE staff SET login = ?1, name = ?2, role = ?3, active = 1, password_hash = ?4, cloud_version = ?5, failed = 0, locked_until = NULL WHERE cloud_user_id = ?6",
                (&login, &name, u.role.name(), &hash, &u.version, u.user_id),
            )?;
            if n == 0 {
                run(
                    c,
                    "INSERT INTO staff (login, name, password_hash, role, created_at, cloud_user_id, cloud_version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    (&login, &name, &hash, u.role.name(), now, u.user_id, &u.version),
                )?;
            }
            Ok(((), vec![]))
        })
    }

    /// Список с сайта: кого там нет — не пускать; сменился пароль, роль или доступ — войдёт снова через сайт
    pub fn apply_site_staff(&mut self, list: &[SiteStaff]) -> Result<()> {
        self.write(|c| {
            for s in all(c, "SELECT * FROM staff WHERE cloud_user_id IS NOT NULL", [], from_row)? {
                let id = s.view.id;
                // Повторился в списке — верен последний
                match list.iter().rev().find(|u| Some(u.user_id) == s.user_id) {
                    None => {
                        if s.view.active {
                            run(c, "UPDATE staff SET active = 0, password_hash = '' WHERE id = ?1", [id])?;
                        }
                        forget(c, id)?;
                    }
                    Some(u) if s.version.as_ref() != Some(&u.version) => {
                        run(
                            c,
                            "UPDATE staff SET name = ?1, role = ?2, password_hash = '', cloud_version = ?3 WHERE id = ?4",
                            (cut(&u.name, 60), u.role.name(), &u.version, id),
                        )?;
                        forget(c, id)?;
                    }
                    Some(u) => {
                        run(c, "UPDATE staff SET name = ?1 WHERE id = ?2", (cut(&u.name, 60), id))?;
                    }
                }
            }
            Ok(((), vec![]))
        })
    }

    /// Касса отключена от сайта: его сотрудники больше не входят
    pub fn drop_site_staff(&mut self) -> Result<()> {
        self.write(|c| {
            run(c, "DELETE FROM staff_tokens WHERE staff_id IN (SELECT id FROM staff WHERE cloud_user_id IS NOT NULL)", [])?;
            run(c, "UPDATE staff SET active = 0, password_hash = '' WHERE cloud_user_id IS NOT NULL", [])?;
            Ok(((), vec![]))
        })
    }

    pub fn rights(&self) -> Result<Rights> {
        load(self.read(), "operatorRights")
    }

    pub fn set_rights(&mut self, by: By, r: Rights) -> Result<Rights> {
        self.write(|c| {
            save(c, "operatorRights", &json!(r))?;
            log(c, by, "rights.set", About::default(), &json!(r))?;
            Ok((r, vec![]))
        })
    }
}
