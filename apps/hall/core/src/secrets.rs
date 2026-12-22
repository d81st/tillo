//! Секреты в базе закрыты ключом из файла рядом с ней (`kassa.secret`): копия базы без этого файла ключа кассы не выдаёт.
//! AES-256-GCM, запись `sealed:v1:<iv>:<тег>:<данные>` — та же, что в `apps/hall/src/secrets.ts`.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::Path;

use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::Engine;
use base64::alphabet;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig, STANDARD, URL_SAFE_NO_PAD};

use crate::errors::Result;

const PREFIX: &str = "sealed:v1:";
const TAG: usize = 16;

pub fn is_sealed(v: &str) -> bool {
    v.starts_with(PREFIX)
}

pub struct Sealer(Aes256Gcm);

impl Sealer {
    /// Ключ из файла; нет файла (или в нём не ключ) — новый
    pub fn from_file(path: &Path) -> Result<Self> {
        let stored = match fs::read(path) {
            Ok(raw) => key_of(&String::from_utf8_lossy(&raw)),
            Err(e) if e.kind() == ErrorKind::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        let key = match stored {
            Some(key) => key,
            None => {
                let key: [u8; 32] = Aes256Gcm::generate_key(OsRng).into();
                if let Some(dir) = path.parent() {
                    fs::create_dir_all(dir)?;
                }
                write_private(path, &STANDARD.encode(key))?;
                key
            }
        };
        Ok(Self(Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key))))
    }

    /// `None` — шифр отказал: такое возможно только на тексте в десятки гигабайт
    pub fn seal(&self, plain: &str) -> Option<String> {
        let iv = Aes256Gcm::generate_nonce(&mut OsRng);
        let mut data = self.0.encrypt(&iv, plain.as_bytes()).ok()?;
        let tag = data.split_off(data.len().checked_sub(TAG)?);
        let b = |x: &[u8]| URL_SAFE_NO_PAD.encode(x);
        Some(format!("{PREFIX}{}:{}:{}", b(&iv), b(&tag), b(&data)))
    }

    /// `None` — не открылось (другой ключ, порча); строка без метки — старая запись, возвращается как есть
    pub fn open(&self, stored: &str) -> Option<String> {
        let Some(sealed) = stored.strip_prefix(PREFIX) else { return Some(stored.to_owned()) };
        let mut parts = sealed.split(':').map(|p| URL_SAFE_NO_PAD.decode(p).ok());
        let (iv, tag, mut data) = (parts.next()??, parts.next()??, parts.next()??);
        if iv.len() != 12 || tag.len() != TAG {
            return None;
        }
        data.extend(tag);
        String::from_utf8(self.0.decrypt(Nonce::from_slice(&iv), data.as_slice()).ok()?).ok()
    }
}

/// Разбор такой же снисходительный, как в Node.js (пробелы, без `=`, оба алфавита): ключ, который читает тот сервер,
/// этот обязан прочитать — иначе он заменил бы файл новым ключом, и секреты в базе пропали бы
fn key_of(text: &str) -> Option<[u8; 32]> {
    let clean: String = text
        .chars()
        .take_while(|c| *c != '=')
        .filter_map(|c| match c {
            '-' => Some('+'),
            '_' => Some('/'),
            'A'..='Z' | 'a'..='z' | '0'..='9' | '+' | '/' => Some(c),
            _ => None,
        })
        .collect();
    let lenient = GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(base64::engine::DecodePaddingMode::Indifferent);
    GeneralPurpose::new(&alphabet::STANDARD, lenient).decode(clean).ok()?.try_into().ok()
}

/// Права — только владельцу (на Windows их задаёт папка установки). Сначала рядом, потом на место одним переименованием: свет,
/// погасший посреди записи, не оставит половину ключа
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    let part = path.with_extension("part");
    let mut o = fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let mut f = o.open(&part)?;
    f.write_all(text.as_bytes())?;
    f.sync_all()?;
    drop(f);
    fs::rename(part, path)
}
