//! Железо игровых компьютеров. Программа ПК называет его при каждом подключении; касса помнит последнее известное и замечает
//! разницу: была память 16 ГБ — стало 8. Прежнее хранится рядом, пока администратор не скажет «проверено».

use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use serde::Serialize;
use serde_json::json;

use super::ids::PcId;
use super::pcs::pc;
use super::{About, By, Hall, all, log, one, run};
use crate::errors::Result;
use crate::protocol::Hardware;

/// Железо компьютера, как его видит администратор
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PcHardware {
    pub pc_id: PcId,
    /// Программа ещё не прислала — пусто
    pub hardware: Option<Hardware>,
    pub at: Option<i64>,
    /// Что было до замены, которую администратор ещё не проверил
    pub was: Option<Hardware>,
}

/// В базе железо лежит текстом JSON
impl FromSql for Hardware {
    fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
        serde_json::from_str(v.as_str()?).map_err(|e| FromSqlError::Other(e.into()))
    }
}

impl ToSql for Hardware {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        serde_json::to_string(self).map(Into::into).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))
    }
}

/// Чего программа на этот раз не узнала (драйвер видеокарты обновляется, диск ещё не отозвался) — то осталось прежним
fn known(told: Hardware, was: Option<&Hardware>) -> Hardware {
    let mut now = told;
    now.disks.sort();
    let Some(was) = was else { return now };
    if now.cpu.is_empty() {
        now.cpu.clone_from(&was.cpu);
    }
    if now.gpu.is_empty() {
        now.gpu.clone_from(&was.gpu);
    }
    if now.ram_mb == 0 {
        now.ram_mb = was.ram_mb;
    }
    if now.disks.is_empty() {
        now.disks.clone_from(&was.disks);
    }
    now
}

/// Замена — только там, где известно и прежнее, и новое: впервые узнали видеокарту — это не подмена
fn replaced(was: &Hardware, now: &Hardware) -> bool {
    (!was.cpu.is_empty() && was.cpu != now.cpu)
        || (!was.gpu.is_empty() && was.gpu != now.gpu)
        || (was.ram_mb != 0 && was.ram_mb != now.ram_mb)
        || (!was.disks.is_empty() && was.disks != now.disks)
}

impl Hall {
    /// Компьютер назвал своё железо; замену — в журнал: что было и что стало
    pub fn note_hardware(&mut self, now: i64, id: PcId, told: Hardware) -> Result<()> {
        self.write(|c| {
            let row: Option<(Option<Hardware>, Option<Hardware>)> =
                one(c, "SELECT hardware, hardware_was FROM pcs WHERE id = ?1 AND removed_at IS NULL", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let Some((was, before)) = row else { return Ok(((), vec![])) };
            let fresh = known(told, was.as_ref());
            if was.as_ref() == Some(&fresh) {
                return Ok(((), vec![]));
            }
            let change = was.filter(|w| replaced(w, &fresh));
            // Вернули на место то, что было до замены, — проверять больше нечего
            let open = before.or_else(|| change.clone()).filter(|b| replaced(b, &fresh));
            run(c, "UPDATE pcs SET hardware = ?1, hardware_at = ?2, hardware_was = ?3 WHERE id = ?4", (&fresh, now, open, id))?;
            if let Some(was) = change {
                log(c, By { now, operator: "" }, "pc.hardware", About { pc: Some(id), session: None }, &json!({ "was": was, "now": fresh }))?;
            }
            Ok(((), vec![]))
        })
    }

    pub fn hardware(&self) -> Result<Vec<PcHardware>> {
        all(self.read(), "SELECT id, hardware, hardware_at, hardware_was FROM pcs WHERE removed_at IS NULL ORDER BY sort, id", [], |r| {
            Ok(PcHardware { pc_id: r.get(0)?, hardware: r.get(1)?, at: r.get(2)?, was: r.get(3)? })
        })
    }

    /// Администратор проверил замену железа
    pub fn check_hardware(&mut self, by: By, id: PcId) -> Result<()> {
        self.write(|c| {
            pc(c, id)?;
            if run(c, "UPDATE pcs SET hardware_was = NULL WHERE id = ?1 AND hardware_was IS NOT NULL", [id])? > 0 {
                log(c, by, "pc.hardware.check", About { pc: Some(id), session: None }, &json!({}))?;
            }
            Ok(((), vec![]))
        })
    }
}
