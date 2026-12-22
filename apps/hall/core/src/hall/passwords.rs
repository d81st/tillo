//! Пароли сотрудников и ПИН гостей: в базе — только проверочная запись, та же, что пишет сервер на Node.js.

use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine, engine::general_purpose::STANDARD};

use crate::errors::{Error, Result};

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
    let hash = derive(secret, &salt, 32).ok_or_else(|| Error::hall("BROKEN", "Пароль не сохранился"))?;
    Ok(format!("s1:{}:{}", STANDARD.encode(salt), STANDARD.encode(hash)))
}

pub(super) fn matches(stored: Option<&str>, secret: &str) -> bool {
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
