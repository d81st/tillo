//! Экран кассира — готовые файлы, вшитые в саму программу. Читаются один раз при запуске и лежат в памяти уже сжатыми: адрес из запроса ищется в
//! списке, а не на диске, поэтому вывести его за пределы папки нельзя вовсе.

use std::collections::HashMap;
use std::io::{self, Write};
use std::path::Path;
use std::sync::Arc;

use axum::body::Bytes;
use axum::http::header::{
    ACCEPT_ENCODING, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HeaderMap, VARY, X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use axum::http::{StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use flate2::Compression;
use flate2::write::GzEncoder;
use rust_embed::Embed;

const MAIN: &str = "index.html";
const POLICY: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:";

/// Собранный экран (`apps/hall/app/dist`). В сборке для разработки читается с диска, в готовой — часть программы
#[derive(Embed)]
#[folder = "../app/dist"]
#[allow_missing = true]
struct Screen;

struct File {
    kind: &'static str,
    plain: Bytes,
    /// Сжатый — если есть что сжимать: по Wi-Fi так быстрее
    gzip: Option<Bytes>,
}

#[derive(Clone, Default)]
pub struct Ui(Arc<HashMap<String, File>>);

/// Тип по расширению и стоит ли сжимать
fn kind(name: &str) -> (&'static str, bool) {
    match name.rsplit_once('.').map_or("", |(_, ext)| ext) {
        "html" => ("text/html; charset=utf-8", true),
        "js" => ("text/javascript; charset=utf-8", true),
        "css" => ("text/css; charset=utf-8", true),
        "json" => ("application/json; charset=utf-8", true),
        "svg" => ("image/svg+xml", true),
        "png" => ("image/png", false),
        "ico" => ("image/x-icon", false),
        "woff2" => ("font/woff2", false),
        _ => ("application/octet-stream", false),
    }
}

impl File {
    fn new(name: &str, plain: Vec<u8>) -> io::Result<Self> {
        let (kind, pack) = kind(name);
        let gzip = if pack && plain.len() > 2048 {
            let mut z = GzEncoder::new(Vec::new(), Compression::default());
            z.write_all(&plain)?;
            Some(z.finish()?.into())
        } else {
            None
        };
        Ok(Self { kind, plain: plain.into(), gzip })
    }
}

fn read(dir: &Path, prefix: &str, out: &mut HashMap<String, File>) -> io::Result<()> {
    for entry in dir.read_dir()? {
        let entry = entry?;
        let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if entry.file_type()?.is_dir() {
            read(&entry.path(), &format!("{name}/"), out)?;
            continue;
        }
        let file = File::new(&name, std::fs::read(entry.path())?)?;
        out.insert(name, file);
    }
    Ok(())
}

impl Ui {
    pub fn load(dir: &Path) -> io::Result<Self> {
        let mut files = HashMap::new();
        read(dir, "", &mut files)?;
        Ok(Self(Arc::new(files)))
    }

    /// Экран, вшитый в программу
    pub fn built_in() -> io::Result<Self> {
        let files = Screen::iter().filter_map(|name| Screen::get(&name).map(|f| File::new(&name, f.data.into_owned()).map(|f| (name.into_owned(), f))));
        Ok(Self(Arc::new(files.collect::<io::Result<_>>()?)))
    }

    /// Файл по адресу; незнакомый адрес — главная страница: дальше разберётся сам экран
    pub fn answer(&self, uri: &Uri, headers: &HeaderMap) -> Response {
        let asked = uri.path().trim_start_matches('/');
        let Some((name, file)) = self.0.get_key_value(asked).or_else(|| self.0.get_key_value(MAIN)) else {
            return (StatusCode::NOT_FOUND, "Экран кассы не собран").into_response();
        };
        // Имена остальных файлов меняются вместе с содержимым — их можно хранить вечно
        let cache = if name.ends_with(MAIN) { "no-cache" } else { "public, max-age=31536000, immutable" };
        let head = [
            (CONTENT_TYPE, file.kind),
            (CACHE_CONTROL, cache),
            (X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (X_FRAME_OPTIONS, "DENY"),
            (CONTENT_SECURITY_POLICY, POLICY),
            (VARY, "Accept-Encoding"),
        ];
        let zipped = headers.get(ACCEPT_ENCODING).and_then(|h| h.to_str().ok()).is_some_and(|h| h.contains("gzip"));
        match &file.gzip {
            Some(z) if zipped => (head, [(CONTENT_ENCODING, "gzip")], z.clone()).into_response(),
            _ => (head, file.plain.clone()).into_response(),
        }
    }
}
