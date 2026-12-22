//! Список компьютеров из другой программы (GameClass и др.): вставили таблицу — получили «название, зона, MAC».

use std::collections::HashSet;

use serde::Serialize;
use serde_json::json;

use super::ids::PcId;
use super::pcs::{insert, normalize_mac};
use super::sessions::open_on;
use super::{About, By, Hall, log, one, trim};
use crate::errors::{Code, Error, Result};

const HEADER: [&str; 11] = ["name", "имя", "название", "компьютер", "пк", "pc", "hostname", "host", "№", "номер", "computer"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportAction {
    Add,
    Update,
    Skip,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ImportLine {
    pub name: String,
    pub zone: String,
    pub mac: String,
    /// Номер строки в тексте, с единицы
    pub line: usize,
    /// Что не так; пусто — годится
    pub problem: String,
    pub action: ImportAction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Import {
    pub lines: Vec<ImportLine>,
    pub added: usize,
    pub updated: usize,
    pub problems: usize,
}

struct Row {
    name: String,
    zone: String,
    mac: String,
}

fn is_number(s: &str) -> bool {
    (1..=3).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

fn is_ip(s: &str) -> bool {
    s.split('.').count() == 4 && s.split('.').all(is_number)
}

/// Одна строка: ячейки через табуляцию, «;» или «,», без них — через пробелы. Адреса IP не нужны
fn parse(line: &str) -> Option<Row> {
    let line = trim(line);
    let table = line.contains(['\t', ';', ',']);
    let cells: Vec<&str> = if table { line.split(['\t', ';', ',']).map(trim).collect() } else { line.split_whitespace().collect() };
    let (mut mac, mut rest) = (String::new(), Vec::new());
    for c in cells.into_iter().filter(|c| !c.is_empty()) {
        match normalize_mac(c) {
            Some(m) if mac.is_empty() => mac = m,
            _ if is_ip(c) => {}
            _ => rest.push(c),
        }
    }
    let (name, zone) = match rest[..] {
        [] if mac.is_empty() => return None,
        [] => (String::new(), ""),
        // «ПК 10»: слово и номер — одно название
        [word, n] if !table && is_number(n) && !word.starts_with(|c: char| c.is_ascii_digit()) => (format!("{word} {n}"), ""),
        [name] => (name.to_owned(), ""),
        [name, zone, ..] if table || rest.len() == 2 => (name.to_owned(), zone),
        // «ПК 7 VIP-1»: последнее слово — зона
        [ref name @ .., zone] => (name.join(" "), zone),
    };
    if mac.is_empty() && HEADER.contains(&name.to_lowercase().as_str()) {
        return None;
    }
    // Одно число — номер компьютера
    let name = if is_number(&name) { format!("ПК {name}") } else { name };
    Some(Row { name, zone: zone.to_owned(), mac })
}

impl Hall {
    /// Загрузить список: новые добавляются, у заведённых (по названию) меняются зона и MAC. `dry_run` — только показать,
    /// что будет. Всё или ничего
    pub fn import_pcs(&mut self, by: By, text: &str, dry_run: bool) -> Result<Import> {
        let room = self.license.room(by.now);
        self.write(|c| {
            let mut seen = HashSet::new();
            let mut lines = Vec::new();
            for (i, raw) in text.split('\n').enumerate() {
                let Some(Row { name, zone, mac }) = parse(raw) else { continue };
                let long = |s: &str, n: usize| s.encode_utf16().count() > n;
                let fresh = seen.insert(name.to_lowercase());
                let exists =
                    one(c, "SELECT id, zone FROM pcs WHERE name = ?1 AND removed_at IS NULL", [&name], |r| Ok((r.get::<_, PcId>(0)?, r.get::<_, String>(1)?)))?;
                let moves = exists.as_ref().filter(|(_, was)| *was != zone).map(|(id, _)| *id);
                let problem = if name.is_empty() {
                    "Нет названия компьютера".to_owned()
                } else if long(&name, 40) {
                    "Название длиннее 40 знаков".to_owned()
                } else if long(&zone, 30) {
                    "Зона длиннее 30 знаков".to_owned()
                } else if !fresh {
                    format!("«{name}» уже есть выше в списке")
                } else if moves.is_some_and(|id| open_on(c, id).unwrap_or(true)) {
                    format!("«{name}»: зону меняют, когда нет сессии")
                } else {
                    String::new()
                };
                let action = match (problem.is_empty(), &exists) {
                    (false, _) => ImportAction::Skip,
                    (true, Some(_)) => ImportAction::Update,
                    (true, None) => ImportAction::Add,
                };
                lines.push(ImportLine { name, zone, mac, line: i + 1, problem, action });
            }
            if lines.is_empty() {
                return Err(Error::hall(Code::Validation, "В списке нет ни одного компьютера"));
            }
            if lines.len() > 200 {
                return Err(Error::hall(Code::Validation, "В списке больше 200 компьютеров — загрузите частями"));
            }
            let count = |a: ImportAction| lines.iter().filter(|l| l.action == a).count();
            let (added, updated, problems) = (count(ImportAction::Add), count(ImportAction::Update), count(ImportAction::Skip));
            let out = Import { added, updated, problems, lines };
            if dry_run {
                return Ok((out, vec![]));
            }
            if problems > 0 {
                return Err(Error::hall(Code::Validation, format!("В списке {problems} строк с ошибками — исправьте их или уберите")));
            }
            let mut changed = Vec::new();
            for l in &out.lines {
                if l.action == ImportAction::Add {
                    let id = insert(c, by, &l.name, &l.zone, &l.mac, room)?;
                    super::pairing::new_code(c, by.now, id)?;
                    continue;
                }
                let sql = "UPDATE pcs SET zone = ?1, mac = CASE WHEN ?2 <> '' THEN ?2 ELSE mac END WHERE name = ?3 AND removed_at IS NULL RETURNING id";
                changed.extend(one(c, sql, (&l.zone, &l.mac, &l.name), |r| r.get::<_, PcId>(0))?);
            }
            log(c, by, "pc.import", About::default(), &json!({ "added": added, "updated": updated }))?;
            Ok((out, changed))
        })
    }

    /// Сетевой адрес платы — чтобы включить компьютер по сети
    pub fn mac_of(&self, id: PcId) -> Result<String> {
        let c = self.read();
        let name = super::pcs::pc(c, id)?.name;
        let mac: Option<String> = one(c, "SELECT mac FROM pcs WHERE id = ?1", [id], |r| r.get(0))?;
        mac.filter(|m| !m.is_empty())
            .ok_or_else(|| Error::hall(Code::NoMac, format!("У «{name}» не указан сетевой адрес (MAC): впишите его в карточке компьютера")))
    }

    /// Команда включения ушла в сеть
    pub fn note_wake(&mut self, by: By, id: PcId) -> Result<()> {
        let mac = self.mac_of(id)?;
        self.write(|c| {
            log(c, by, "pc.wake", About { pc: Some(id), session: None }, &json!({ "mac": mac }))?;
            Ok(((), vec![]))
        })
    }
}
