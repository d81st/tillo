//! Выпуски программы ПК: папка `updates` рядом с базой. В неё кладут два файла от сборки — `TilloPc-<версия>.exe` и
//! `TilloPc-<версия>.release.json`. Раздаётся только то, что подписано сборкой и не изменилось ни на байт; компьютер проверяет
//! подпись ещё раз сам.

use std::cmp::Ordering;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::SystemTime;

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::errors::Result;
use crate::license::PublicKey;
use crate::protocol::UpdateOffer;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Release {
    pub version: String,
    pub size: i64,
    pub sha256: String,
    pub notes: String,
    pub signature: String,
    /// Подпись верна, файл на месте и цел — можно раздавать
    pub ok: bool,
    /// Почему нельзя
    pub problem: String,
    #[serde(skip)]
    pub path: PathBuf,
}

impl Release {
    /// Как выпуск предлагают компьютеру; `auto` — ставить, как только он свободен
    pub fn offer(self, auto: bool) -> UpdateOffer {
        UpdateOffer { version: self.version, size: self.size, sha256: self.sha256, signature: self.signature, auto }
    }
}

/// Файл не менялся с прошлой проверки — его сумма известна: выпуск — семьдесят мегабайт
type Seen = HashMap<PathBuf, (SystemTime, u64, String)>;

pub struct Updates {
    dir: PathBuf,
    key: Option<PublicKey>,
    sums: Mutex<Seen>,
}

/// «1.10.0» новее «1.9.0»
fn numbers(v: &str) -> Vec<u32> {
    v.split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

fn newer(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (numbers(a), numbers(b));
    let n = a.len().max(b.len());
    a.resize(n, 0);
    b.resize(n, 0);
    a.cmp(&b)
}

/// Три или четыре числа через точку
pub fn is_version(v: &str) -> bool {
    let parts: Vec<&str> = v.split('.').collect();
    (3..=4).contains(&parts.len()) && parts.iter().all(|p| (1..=4).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
}

impl Updates {
    pub fn new(dir: PathBuf, key: Option<PublicKey>) -> Result<Self> {
        fs::create_dir_all(&dir)?;
        Ok(Self { dir, key, sums: Mutex::default() })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn enabled(&self) -> bool {
        self.key.is_some()
    }

    fn sum(&self, path: &Path) -> io::Result<String> {
        let meta = fs::metadata(path)?;
        let (at, size) = (meta.modified()?, meta.len());
        let known = self.sums.lock().unwrap_or_else(PoisonError::into_inner).get(path).filter(|s| s.0 == at && s.1 == size).map(|s| s.2.clone());
        if let Some(sum) = known {
            return Ok(sum);
        }
        // Считается по частям: держать весь файл в памяти незачем
        let mut hash = Sha256::new();
        io::copy(&mut File::open(path)?, &mut hash)?;
        let sum: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        self.sums.lock().unwrap_or_else(PoisonError::into_inner).insert(path.to_owned(), (at, size, sum.clone()));
        Ok(sum)
    }

    /// Проверить выпуск. `Err` — почему его нельзя раздавать
    fn verify(&self, m: &Value, r: &Release) -> std::result::Result<PathBuf, String> {
        let key = self.key.as_ref().ok_or("Проверка подписи выпусков не настроена в этой кассе — раздавать нельзя")?;
        let hex = r.sha256.len() == 64 && r.sha256.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        let file = m["file"].as_str().filter(|f| !f.contains(['/', '\\']) && f.to_owned().ends_with(".exe"));
        let (Some(file), true) = (file, m["product"] == "pc" && is_version(&r.version) && hex && r.size > 0) else {
            return Err("Описание выпуска заполнено неверно".into());
        };
        if !key.signed(&format!("tillo-release|pc|{}|{}|{}", r.version, r.sha256, r.size), &r.signature) {
            return Err("Подпись выпуска не сошлась — выпуск не наш или повреждён".into());
        }
        let path = self.dir.join(file);
        let Ok(meta) = fs::metadata(&path) else { return Err(format!("Нет файла {file} рядом с описанием")) };
        if i64::try_from(meta.len()).ok() != Some(r.size) || self.sum(&path).ok().as_ref() != Some(&r.sha256) {
            return Err("Файл программы не совпал с описанием (размер или контрольная сумма) — скопируйте выпуск заново".into());
        }
        Ok(path)
    }

    /// Все выпуски из папки, новые сверху. Читает файлы — звать там, где никого не задержит
    pub fn list(&self) -> Result<Vec<Release>> {
        let mut out = Vec::new();
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.ends_with(".release.json") {
                continue;
            }
            let none = |problem: &str| Release {
                version: name.clone(),
                size: 0,
                sha256: String::new(),
                notes: String::new(),
                signature: String::new(),
                ok: false,
                problem: problem.to_owned(),
                path: PathBuf::new(),
            };
            let Some(m) = fs::read(entry.path()).ok().and_then(|raw| serde_json::from_slice::<Value>(&raw).ok()).filter(Value::is_object) else {
                out.push(none("Файл описания выпуска не читается"));
                continue;
            };
            let text = |k: &str| m[k].as_str().unwrap_or("").to_owned();
            let mut r = Release {
                version: m["version"].as_str().unwrap_or(&name).to_owned(),
                size: m["size"].as_i64().unwrap_or(0),
                sha256: text("sha256"),
                notes: text("notes").chars().take(500).collect(),
                signature: text("signature"),
                ..none("")
            };
            match self.verify(&m, &r) {
                Ok(path) => (r.ok, r.path) = (true, path),
                Err(why) => r.problem = why,
            }
            out.push(r);
        }
        out.sort_by(|a, b| newer(&b.version, &a.version));
        Ok(out)
    }

    /// Выпуск, который можно раздавать
    pub fn get(&self, version: &str) -> Result<Option<Release>> {
        Ok(self.list()?.into_iter().find(|r| r.ok && r.version == version))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert_eq!(newer("1.10.0", "1.9.9"), Ordering::Greater);
        assert_eq!(newer("1.2.0", "1.2"), Ordering::Equal);
        for good in ["0.1.2", "1.22.333.4444"] {
            assert!(is_version(good), "{good}");
        }
        for bad in ["1.2", "1.2.x", "1.2.3.4.5", "1..3", "12345.1.1", "1.2.3\n"] {
            assert!(!is_version(bad), "{bad}");
        }
    }
}
