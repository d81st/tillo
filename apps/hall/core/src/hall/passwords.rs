//! Пароли сотрудников и ПИН гостей: в базе — только проверочная запись, та же, что пишет сервер на Node.js.
//!
//! Проверка нарочно тяжёлая (десятки миллисекунд), поэтому она отделена от зала: зал задаёт [`Question`], её считает любое
//! свободное ядро, а решает по [`Answer`] снова зал. Подделать ответ нельзя: его даёт только [`Question::check`].

use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine, engine::general_purpose::STANDARD};

use crate::errors::{Code, Error, Result};

fn derive(secret: &str, salt: &[u8], len: usize) -> Option<Vec<u8>> {
    let mut out = vec![0; len];
    // Те же настройки, что у scryptSync в Node.js: N = 2^14, r = 8, p = 1
    let params = scrypt::Params::new(14, 8, 1, 32).ok()?;
    scrypt::scrypt(secret.as_bytes(), salt, &params, &mut out).ok()?;
    Some(out)
}

pub(super) fn hash(secret: &str) -> Result<String> {
    let mut salt = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let hash = derive(secret, &salt, 32).ok_or_else(|| Error::hall(Code::Broken, "Пароль не сохранился"))?;
    Ok(format!("s1:{}:{}", STANDARD.encode(salt), STANDARD.encode(hash)))
}

/// Что проверить. Кого искали и чем закрыт вход; вход заперт или такого нет — проверять нечего
#[derive(Debug)]
pub struct Question<Who> {
    pub(super) who: Option<Who>,
    pub(super) stored: Option<String>,
}

#[derive(Debug)]
pub struct Answer<Who> {
    pub(super) who: Option<Who>,
    /// Запись, к которой секрет подошёл
    right: Option<String>,
}

impl<Who> Question<Who> {
    /// Тяжёлый расчёт: звать там, где он никого не задержит
    pub fn check(self, secret: &str) -> Answer<Who> {
        Answer { who: self.who, right: self.stored.filter(|s| matches(Some(s), secret)) }
    }
}

impl<Who> Answer<Who> {
    /// Подошёл — и запись с тех пор не сменили
    pub(super) fn fits(&self, stored: Option<&str>) -> bool {
        self.right.is_some() && self.right.as_deref() == stored
    }
}

fn matches(stored: Option<&str>, secret: &str) -> bool {
    let check = || {
        let mut p = stored?.split(':');
        let (v, salt, hash) = (p.next()?, p.next()?, p.next()?);
        let want = STANDARD.decode(hash).ok()?;
        let got = derive(secret, &STANDARD.decode(salt).ok()?, want.len())?;
        // Сравнение за одно и то же время, сколько бы байтов ни совпало
        Some(v == "s1" && !want.is_empty() && got.iter().zip(&want).fold(0, |d, (a, b)| d | (a ^ b)) == 0)
    };
    check().unwrap_or(false)
}
