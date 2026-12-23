//! Готовая программа целиком: запуск, вторая касса рядом, копия базы с перезапуском.
#![allow(clippy::unwrap_used)]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

struct Kassa(Child);

impl Drop for Kassa {
    fn drop(&mut self) {
        drop(self.0.kill());
        drop(self.0.wait());
    }
}

fn kassa(dir: &Path, port: u16) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_tillo-hall"));
    c.env("HALL_DB", dir.join("hall.db")).env("HALL_PORT", port.to_string()).env("HALL_DISCOVERY_PORT", "0").env("HALL_CLOUD_URL", "off");
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    c
}

/// Запрос к кассе; `None` — она сейчас не отвечает
fn ask(port: u16, method: &str, path: &str, token: &str, body: &Value) -> Option<Value> {
    let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let body = if body.is_null() { String::new() } else { body.to_string() };
    write!(
        s,
        "{method} /api{path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nAuthorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut answer = String::new();
    s.read_to_string(&mut answer).ok()?;
    serde_json::from_str(answer.split_once("\r\n\r\n")?.1).ok()
}

fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let from = Instant::now();
    while !ok() {
        assert!(from.elapsed() < Duration::from_secs(20), "не дождались: {what}");
        sleep(Duration::from_millis(50));
    }
}

fn place(name: &str) -> (PathBuf, u16) {
    let dir = std::env::temp_dir().join(format!("tillo-life-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let port = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port();
    (dir, port)
}

#[test]
fn restores_copy_in_the_same_process() {
    let (dir, port) = place("copy");
    let mut run = Kassa(kassa(&dir, port).spawn().unwrap());
    let club = || ask(port, "GET", "/status", "", &Value::Null).map(|s| s["club"].clone());
    until("касса открылась", || club().is_some());
    let boss = json!({ "clubName": "Арена", "login": "admin", "name": "Админ", "password": "admin-123" });
    let token = ask(port, "POST", "/setup", "", &boss).unwrap()["token"].as_str().unwrap().to_owned();
    let copies = ask(port, "POST", "/backups", &token, &Value::Null).unwrap();
    let name = copies["items"].as_array().unwrap().iter().filter_map(|c| c["name"].as_str()).find(|n| n.contains("manual")).unwrap().to_owned();
    ask(port, "PUT", "/club", &token, &json!({ "clubName": "Другое" })).unwrap();
    assert_eq!(club(), Some(json!("Другое")));

    // Дважды: и вторая жизнь кассы умеет перезапускаться
    for _ in 0..2 {
        assert_eq!(ask(port, "POST", "/backups/restore", &token, &json!({ "name": name })).unwrap()["restarting"], json!(true));
        until("копия поставлена", || club() == Some(json!("Арена")));
        ask(port, "PUT", "/club", &token, &json!({ "clubName": "Другое" })).unwrap();
        assert_eq!(club(), Some(json!("Другое")));
    }
    assert!(run.0.try_wait().unwrap().is_none(), "процесс — тот же");
    drop(run);
    std::fs::remove_dir_all(dir).unwrap();
}

/// Кассу запустили второй раз: первая работает, а вторая не успевает тронуть её базу — даже если ждёт копия
#[test]
fn second_kassa_does_no_harm() {
    let (dir, port) = place("second");
    let first = Kassa(kassa(&dir, port).spawn().unwrap());
    until("касса открылась", || ask(port, "GET", "/status", "", &Value::Null).is_some());
    let boss = json!({ "clubName": "Арена", "login": "admin", "name": "Админ", "password": "admin-123" });
    ask(port, "POST", "/setup", "", &boss).unwrap();
    let copy = std::fs::read_dir(dir.join("backups")).unwrap().next().unwrap().unwrap().file_name();
    // Отметка «поставить копию»: её снимает тот, кто копию ставит
    let wanted = dir.join("hall.db.restore");
    std::fs::write(&wanted, dir.join("backups").join(copy).to_str().unwrap()).unwrap();

    let second = kassa(&dir, port).output().unwrap();
    assert_eq!(second.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&second.stderr).contains(&format!("порт {port} занят")), "{second:?}");
    assert_eq!(ask(port, "GET", "/status", "", &Value::Null).unwrap()["club"], json!("Арена"));
    assert!(wanted.exists(), "вторая касса взялась за базу первой");
    drop(first);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn unknown_command_only_helps() {
    let (dir, port) = place("help");
    let mut run = kassa(&dir, port).arg("--watch").spawn().unwrap();
    let mut first = String::new();
    BufReader::new(run.stdout.take().unwrap()).read_line(&mut first).unwrap();
    assert_eq!((first.trim(), run.wait().unwrap().code()), ("Касса Tillo", Some(2)));
    assert!(!dir.join("hall.db").exists());
    std::fs::remove_dir_all(dir).unwrap();
}
