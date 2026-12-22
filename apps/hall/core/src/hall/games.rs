//! Список игр на экране компьютера: гость запускает игру в один клик, каждый компьютер получает игры своей зоны.

use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::ids::{GameId, PcId};
use super::pcs::every;
use super::settings::is_full_path;
use super::{About, By, Hall, all, cut, log, new_id, one, run, trim};
use crate::errors::{Code, Error, Result};
use crate::protocol::{Game, GameKind};

/// Запуск из прошлого принимается, но не старше недели и не из будущего
const LATE_MS: i64 = 7 * 86_400_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ListedGame {
    #[serde(flatten)]
    pub game: Game,
    /// Где видна; пусто — везде
    pub zones: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewGame {
    pub name: String,
    #[serde(default)]
    pub category: String,
    pub kind: GameKind,
    pub launch: String,
    #[serde(default)]
    pub args: String,
    #[serde(default)]
    pub zones: Vec<String>,
}

fn from_row(r: &Row) -> rusqlite::Result<ListedGame> {
    let zones: String = r.get("zones")?;
    Ok(ListedGame {
        game: Game {
            id: r.get("id")?,
            name: r.get("name")?,
            category: r.get("category")?,
            kind: r.get("kind")?,
            launch: r.get("launch")?,
            args: r.get("args")?,
        },
        zones: zones.split('\n').filter(|z| !z.is_empty()).map(str::to_owned).collect(),
    })
}

pub(super) fn games(c: &Connection) -> Result<Vec<ListedGame>> {
    all(c, "SELECT * FROM games WHERE removed_at IS NULL ORDER BY category, name COLLATE NOCASE, id", [], from_row)
}

fn game(c: &Connection, id: GameId) -> Result<ListedGame> {
    one(c, "SELECT * FROM games WHERE id = ?1 AND removed_at IS NULL", [id], from_row)?.ok_or_else(|| Error::hall(Code::NotFound, "Игра не найдена"))
}

fn clean(i: &NewGame) -> Result<NewGame> {
    let (name, launch) = (trim(&i.name), trim(&i.launch));
    let invalid = |text: &str| Err(Error::hall(Code::Validation, text));
    if name.is_empty() {
        return invalid("Название игры");
    }
    match i.kind {
        GameKind::Steam if !(1..=10).contains(&launch.len()) || !launch.bytes().all(|b| b.is_ascii_digit()) => {
            return invalid("Для Steam — номер игры (например, 730 для CS2)");
        }
        GameKind::Epic if !(1..=100).contains(&launch.len()) || !launch.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b)) => {
            return invalid("Для Epic — имя игры из её файла установки");
        }
        GameKind::Exe if !is_full_path(launch) => return invalid("Полный путь к программе: C:\\Games\\…\\game.exe"),
        _ => {}
    }
    let mut zones: Vec<String> = Vec::new();
    for z in i.zones.iter().map(|z| trim(z)).filter(|z| !z.is_empty()) {
        if !zones.iter().any(|x| x == z) {
            zones.push(z.to_owned());
        }
    }
    Ok(NewGame { name: cut(name, 80), category: cut(trim(&i.category), 40), kind: i.kind, launch: cut(launch, 260), args: cut(trim(&i.args), 260), zones })
}

/// Такой же запуск уже есть в списке
fn check_new(c: &Connection, g: &NewGame, except: Option<GameId>) -> Result<()> {
    let sql = "SELECT 1 FROM games WHERE kind = ?1 AND launch = ?2 AND removed_at IS NULL AND id IS NOT ?3";
    match one(c, sql, (g.kind, &g.launch, except), |_| Ok(()))? {
        Some(()) => Err(Error::hall(Code::Duplicate, "Эта игра уже в списке")),
        None => Ok(()),
    }
}

impl Hall {
    pub fn games(&self) -> Result<Vec<ListedGame>> {
        games(self.read())
    }

    /// Новая игра (`id` пуст) или правка; изменения сразу уходят на компьютеры
    pub fn save_game(&mut self, by: By, id: Option<GameId>, i: &NewGame) -> Result<ListedGame> {
        self.write(|c| {
            if let Some(id) = id {
                game(c, id)?;
            }
            let g = clean(i)?;
            check_new(c, &g, id)?;
            let zones = g.zones.join("\n");
            let fields = (&g.name, &g.category, g.kind, &g.launch, &g.args, &zones);
            let (id, kind) = if let Some(id) = id {
                let (a, b, k, l, x, z) = fields;
                run(c, "UPDATE games SET name = ?1, category = ?2, kind = ?3, launch = ?4, args = ?5, zones = ?6 WHERE id = ?7", (a, b, k, l, x, z, id))?;
                (id, "game.update")
            } else {
                run(c, "INSERT INTO games (name, category, kind, launch, args, zones) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", fields)?;
                (new_id(c), "game.add")
            };
            log(c, by, kind, About::default(), &json!({ "id": id, "name": g.name }))?;
            Ok((game(c, id)?, every(c)?))
        })
    }

    pub fn remove_game(&mut self, by: By, id: GameId) -> Result<()> {
        self.write(|c| {
            let g = game(c, id)?;
            run(c, "UPDATE games SET removed_at = ?1 WHERE id = ?2", (by.now, id))?;
            log(c, by, "game.remove", About::default(), &json!({ "id": id, "name": g.game.name }))?;
            Ok(((), every(c)?))
        })
    }

    /// Гость запустил игру. `at` — от компьютера: запуски без связи приходят позже
    pub fn game_launched(&mut self, now: i64, pc: PcId, game: GameId, at: Option<i64>) -> Result<()> {
        let at = at.filter(|at| (now - LATE_MS..=now + 60_000).contains(at)).map_or(now, |at| at.min(now));
        self.write(|c| {
            run(c, "INSERT INTO game_launches (game_id, pc_id, at) SELECT id, ?1, ?2 FROM games WHERE id = ?3", (pc, at, game))?;
            Ok(((), vec![]))
        })
    }
}
