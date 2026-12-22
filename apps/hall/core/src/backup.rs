//! Копии базы: раз в день сама, по кнопке — сколько угодно; восстановление — при следующем запуске. Имена файлов и отметка
//! «поставить копию» — те же, что в `apps/hall/src/backup.ts`: копию, сделанную одним сервером, ставит и другой.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use crate::db::Db;
use crate::errors::{Code, Error, Result};

const KEEP: usize = 14;
const KEEP_BEFORE_RESTORE: usize = 3;
const DAY: i64 = 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Daily,
    Manual,
    BeforeRestore,
}

impl Kind {
    const fn name(self) -> &'static str {
        match self {
            Self::Daily => "daily",
            Self::Manual => "manual",
            Self::BeforeRestore => "before-restore",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BackupInfo {
    pub name: String,
    /// Когда сделана, мс
    pub at: i64,
    pub size: u64,
    pub kind: Kind,
}

pub struct Backups {
    db_path: PathBuf,
    dir: PathBuf,
    tz_offset_min: i64,
}

impl Backups {
    pub fn new(db_path: impl Into<PathBuf>, dir: impl Into<PathBuf>, tz_offset_min: i64) -> Self {
        Self { db_path: db_path.into(), dir: dir.into(), tz_offset_min }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Копия базы прямо сейчас — целостная, даже пока касса работает
    pub fn make(&self, db: &Db, kind: Kind, now: i64) -> Result<BackupInfo> {
        fs::create_dir_all(&self.dir)?;
        let name = free_name(&self.dir, now, self.tz_offset_min, kind);
        let tmp = self.dir.join(format!("{name}.part"));
        remove(&tmp)?;
        vacuum_into(db.conn(), &tmp)?;
        fs::rename(&tmp, self.dir.join(&name))?;
        self.prune()?;
        self.info(&name).ok_or_else(|| Error::Io(io::ErrorKind::NotFound.into()))
    }

    /// Новые сверху
    pub fn list(&self) -> Result<Vec<BackupInfo>> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(e) => e,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        let mut all = Vec::new();
        for entry in entries {
            all.extend(entry?.file_name().to_str().and_then(|n| self.info(n)));
        }
        all.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| b.name.cmp(&a.name)));
        Ok(all)
    }

    /// Сегодня (по часам клуба) копии ещё не было — сделать
    pub fn ensure_daily(&self, db: &Db, now: i64) -> Result<Option<BackupInfo>> {
        let stamp = stamp(now, self.tz_offset_min);
        let today = format!("tillo-{}", stamp.split('-').next().unwrap_or_default());
        if self.list()?.iter().any(|b| b.kind != Kind::BeforeRestore && b.name.starts_with(&today)) {
            return Ok(None);
        }
        self.make(db, Kind::Daily, now).map(Some)
    }

    /// Поставить копию при следующем запуске. Проверяется сейчас и целиком: испорченная рабочую базу не заменит
    pub fn request_restore(&self, name: &str) -> Result<BackupInfo> {
        let info = self.info(name).ok_or_else(|| Error::hall(Code::NotFound, "Такой копии нет"))?;
        let path = self.dir.join(&info.name);
        if !is_whole(&path).unwrap_or(false) {
            return Err(Error::hall(Code::BadBackup, "Копия повреждена — выберите другую"));
        }
        fs::write(marker_of(&self.db_path), text(&path)?)?;
        Ok(info)
    }

    /// Отметка «поставить копию» есть — касса ждёт перезапуска
    pub fn pending_restore(&self) -> Option<String> {
        base_name(fs::read_to_string(marker_of(&self.db_path)).ok()?.trim())
    }

    pub fn cancel_restore(&self) -> Result<()> {
        Ok(remove(&marker_of(&self.db_path))?)
    }

    fn info(&self, name: &str) -> Option<BackupInfo> {
        let kind = kind_of(name)?;
        let meta = fs::metadata(self.dir.join(name)).ok()?;
        Some(BackupInfo { name: name.to_owned(), at: ms(meta.modified().ok()?), size: meta.len(), kind })
    }

    fn prune(&self) -> Result<()> {
        let (before, regular): (Vec<_>, Vec<_>) = self.list()?.into_iter().partition(|b| b.kind == Kind::BeforeRestore);
        for b in regular.iter().skip(KEEP).chain(before.iter().skip(KEEP_BEFORE_RESTORE)) {
            let path = self.dir.join(&b.name);
            remove(&path)?;
            remove(&beside(&path, "-wal"))?;
        }
        Ok(())
    }
}

/// При запуске, до открытия базы: есть отметка — текущая база уходит в копию «перед восстановлением», на её место
/// ставится выбранная. Возвращает имя поставленной копии.
///
/// Свет может пропасть на любом шаге: копия кладётся рядом и заменяет базу одним переименованием, отметка снимается
/// последней — следующий запуск повторит сначала. Ошибка (нет места) — отметка снята, текущая база не тронута.
pub fn apply_pending_restore(db_path: &Path, backup_dir: &Path, now: i64, tz_offset_min: i64) -> Result<Option<String>> {
    let marker = marker_of(db_path);
    if !marker.exists() {
        return Ok(None);
    }
    let next = beside(db_path, ".next");
    let out = put_back(db_path, backup_dir, &marker, &next, now, tz_offset_min);
    let unmarked = remove(&marker);
    if out.is_err() {
        // Главное — первая ошибка; остаток копии рядом с базой не мешает и перезапишется
        let _ = remove(&next);
    }
    let out = out?;
    unmarked?;
    Ok(out)
}

fn put_back(db_path: &Path, backup_dir: &Path, marker: &Path, next: &Path, now: i64, tz: i64) -> Result<Option<String>> {
    let source = fs::read_to_string(marker)?;
    let source = Path::new(source.trim());
    if !source.exists() {
        return Ok(None);
    }
    if let Some(dir) = db_path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::copy(source, next)?;
    fs::OpenOptions::new().write(true).open(next)?.sync_all()?;
    fs::create_dir_all(backup_dir)?;
    if db_path.exists() {
        save_current(db_path, &backup_dir.join(free_name(backup_dir, now, tz, Kind::BeforeRestore)))?;
    }
    for ext in ["-wal", "-shm"] {
        remove(&beside(db_path, ext))?;
    }
    fs::rename(next, db_path)?;
    Ok(source.to_str().and_then(base_name))
}

/// Текущая база целиком, вместе с журналом WAL. Повреждена — файлами как есть: её-то обычно и восстанавливают
fn save_current(db_path: &Path, to: &Path) -> Result<()> {
    let whole = Connection::open(db_path).map_err(Error::from).and_then(|c| vacuum_into(&c, to));
    if whole.is_err() {
        fs::copy(db_path, to)?;
        let wal = beside(db_path, "-wal");
        if wal.exists() {
            fs::copy(wal, beside(to, "-wal"))?;
        }
    }
    Ok(())
}

fn is_whole(path: &Path) -> Result<bool> {
    let c = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let check: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    Ok(check == "ok" && c.table_exists(None, "pcs")?)
}

fn vacuum_into(c: &Connection, to: &Path) -> Result<()> {
    c.execute("VACUUM INTO ?1", [text(to)?])?;
    Ok(())
}

/* ---------- Имена и файлы ---------- */

/// Имя новой копии; за одну секунду их бывает несколько — тогда с номером
fn free_name(dir: &Path, now: i64, tz: i64, kind: Kind) -> String {
    let base = format!("tillo-{}-{}", stamp(now, tz), kind.name());
    let mut name = format!("{base}.db");
    let mut n = 1;
    while dir.join(&name).exists() {
        name = format!("{base}-{n}.db");
        n += 1;
    }
    name
}

/// `tillo-20261120-143005-manual.db`, возможно с номером: `…-manual-1.db`. Всё остальное в папке — не копии
fn kind_of(name: &str) -> Option<Kind> {
    let digits = |s: &str, n: usize| s.len() == n && s.bytes().all(|b| b.is_ascii_digit());
    let mut parts = name.strip_prefix("tillo-")?.strip_suffix(".db")?.splitn(3, '-');
    let (date, time, rest) = (parts.next()?, parts.next()?, parts.next()?);
    if !digits(date, 8) || !digits(time, 6) {
        return None;
    }
    [Kind::Daily, Kind::Manual, Kind::BeforeRestore]
        .into_iter()
        .find(|k| rest.strip_prefix(k.name()).is_some_and(|n| n.is_empty() || n.strip_prefix('-').is_some_and(|n| !n.is_empty() && digits(n, n.len()))))
}

/// `20261120-143005` — по часам клуба
fn stamp(now: i64, tz: i64) -> String {
    let local = now + tz * 60_000;
    let (y, m, d) = civil(local.div_euclid(DAY));
    let s = local.rem_euclid(DAY) / 1000;
    format!("{y}{m:02}{d:02}-{:02}{:02}{:02}", s / 3600, s / 60 % 60, s % 60)
}

/// Год, месяц и число по номеру дня от 1970-01-01. Счёт — от 1 марта: високосный день тогда последний в году
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

fn marker_of(db_path: &Path) -> PathBuf {
    beside(db_path, ".restore")
}

/// Файл рядом: `hall.db` → `hall.db-wal`
fn beside(path: &Path, ext: &str) -> PathBuf {
    let mut s = OsString::from(path);
    s.push(ext);
    s.into()
}

fn base_name(path: &str) -> Option<String> {
    Some(Path::new(path).file_name()?.to_str()?.to_owned())
}

fn text(path: &Path) -> io::Result<&str> {
    path.to_str().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "путь не в Unicode"))
}

/// Удалить, если есть
fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn ms(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).ok().and_then(|d| i64::try_from(d.as_millis()).ok()).unwrap_or(0)
}
