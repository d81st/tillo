//! Где касса держит базу, копии и журнал.
//!
//! У установленной всё в одной папке (`--home`): `hall.db`, `kassa.secret`, `updates`, `logs` и `kassa.json` — куда класть
//! копии базы, если не рядом. Без `--home` (разработка и проверки) — `HALL_DB` и `HALL_BACKUP_DIR`.

use std::env::var;
use std::io;
use std::path::{Path, PathBuf, absolute};

use serde::{Deserialize, Serialize};

const SETTINGS: &str = "kassa.json";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Home {
    pub db: PathBuf,
    pub backups: PathBuf,
    /// Папка журнала; нет — касса пишет в окно консоли
    pub logs: Option<PathBuf>,
}

/// Что выбрали при установке
#[derive(Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    #[serde(skip_serializing_if = "Option::is_none")]
    backup_dir: Option<String>,
}

impl Home {
    pub fn installed(dir: &Path) -> io::Result<Self> {
        let dir = absolute(dir)?;
        // Файла нет или он испорчен — копии рядом с базой: касса открывается в любом случае
        let settings: Settings = std::fs::read(dir.join(SETTINGS)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let chosen = settings.backup_dir.map(|d| d.trim().to_owned()).filter(|d| !d.is_empty());
        Ok(Self { db: dir.join("hall.db"), backups: chosen.map_or_else(|| dir.join("backups"), PathBuf::from), logs: Some(dir.join("logs")) })
    }

    pub fn from_env() -> io::Result<Self> {
        let db = absolute(var("HALL_DB").unwrap_or_else(|_| "hall.db".to_owned()))?;
        let backups = var("HALL_BACKUP_DIR").map_or_else(|_| db.with_file_name("backups"), PathBuf::from);
        Ok(Self { db, backups, logs: None })
    }

    /// Папка базы: рядом с ней ключ кассы и выпуски программы ПК
    pub fn dir(&self) -> &Path {
        self.db.parent().unwrap_or(Path::new("."))
    }
}

/// Запомнить выбранную при установке папку копий; пусто — рядом с базой
pub fn choose_backups(home: &Path, dir: Option<&Path>) -> io::Result<()> {
    let settings = Settings { backup_dir: dir.map(|d| d.to_string_lossy().into_owned()) };
    std::fs::write(home.join(SETTINGS), serde_json::to_vec(&settings)?)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn settings() {
        let dir = std::env::temp_dir().join(format!("tillo-home-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let near = dir.join("backups");
        let backups = || Home::installed(&dir).unwrap().backups;
        assert_eq!(backups(), near);
        choose_backups(&dir, Some(Path::new("/другой диск/копии"))).unwrap();
        assert_eq!(backups(), Path::new("/другой диск/копии"));
        // Файл нынешней кассы на Node.js — тот же
        for (text, want) in
            [(r#"{"backupDir":"/d/copies"}"#, Path::new("/d/copies")), (r#"{"backupDir":"  "}"#, &near), ("{", &near), (r#"{"backupDir":5}"#, &near)]
        {
            std::fs::write(dir.join(SETTINGS), text).unwrap();
            assert_eq!(backups(), want, "{text}");
        }
        choose_backups(&dir, None).unwrap();
        assert_eq!(backups(), near);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
