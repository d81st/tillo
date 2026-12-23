//! Фирменный стиль клуба на экранах компьютеров: цвет и логотип приходят с сайта и лежат в базе — экраны верны и без интернета.

use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use super::Hall;
use super::pcs::every;
use super::settings::{flag, put};
use crate::errors::{Code, Error, Result};
use crate::protocol::BrandLook;

const LOGO_MAX: usize = 400_000;
/// PNG и JPEG — то, что читает Windows
const PICTURES: [&[u8]; 2] = [b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff"];

/// Вид, как его отдаёт сайт
#[derive(Debug, Clone, Deserialize)]
pub struct SiteBrand {
    pub accent: String,
    pub logo: Option<SiteLogo>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SiteLogo {
    pub hash: String,
    /// Файл в base64
    pub data: String,
}

impl SiteLogo {
    /// Картинка, которую компьютер покажет, и тот самый файл: отпечаток — начало его SHA-256
    fn fits(&self) -> bool {
        STANDARD.decode(&self.data).is_ok_and(|b| {
            let sum: String = Sha256::digest(&b).iter().take(8).map(|x| format!("{x:02x}")).collect();
            b.len() <= LOGO_MAX && PICTURES.iter().any(|p| b.starts_with(p)) && sum == self.hash
        })
    }
}

/// Что лежит в базе; `mark` — метка сайта: по ней видно, что вид уже забран
#[derive(Serialize, Deserialize)]
struct Stored {
    mark: String,
    accent: String,
    logo: String,
}

fn stored(c: &Connection) -> Result<Option<Stored>> {
    Ok(flag(c, "brand")?.and_then(|v| serde_json::from_str(&v).ok()))
}

pub(super) fn look(c: &Connection) -> Result<Option<BrandLook>> {
    Ok(stored(c)?.map(|s| BrandLook { accent: s.accent, logo: s.logo }))
}

fn is_color(s: &str) -> bool {
    s.strip_prefix('#').is_some_and(|h| h.len() == 6 && h.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
}

impl Hall {
    /// Метка вида, который уже на экранах; пусто — обычный
    pub fn brand_mark(&self) -> Result<String> {
        Ok(stored(self.read())?.map(|s| s.mark).unwrap_or_default())
    }

    /// Вид с сайта — на все экраны; `None` — обычный. Негодную картинку не берём: на экране будет буква названия
    pub fn set_brand(&mut self, brand: Option<(&str, &SiteBrand)>) -> Result<()> {
        if brand.is_none() && stored(self.read())?.is_none() {
            return Ok(());
        }
        if brand.is_some_and(|(_, b)| !is_color(&b.accent)) {
            return Err(Error::hall(Code::Validation, "Сайт прислал непонятный цвет клуба"));
        }
        let logo = brand.and_then(|(_, b)| b.logo.as_ref()).filter(|l| l.fits());
        let look = brand.map(|(mark, b)| Stored { mark: mark.to_owned(), accent: b.accent.clone(), logo: logo.map(|l| l.hash.clone()).unwrap_or_default() });
        let look = look.map(|s| json!(s).to_string());
        self.write(|c| {
            put(c, "brand", look.as_deref())?;
            put(c, "brandLogo", logo.map(|l| l.data.as_str()))?;
            Ok(((), every(c)?))
        })
    }

    /// Файл логотипа для компьютера; отпечаток не тот (вид уже сменили) — `None`
    pub fn brand_logo(&self, hash: &str) -> Result<Option<Vec<u8>>> {
        if hash.is_empty() || look(self.read())?.is_none_or(|b| b.logo != hash) {
            return Ok(None);
        }
        Ok(flag(self.read(), "brandLogo")?.and_then(|v| STANDARD.decode(v).ok()))
    }
}
