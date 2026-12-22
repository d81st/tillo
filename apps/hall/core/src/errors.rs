//! Ошибки зала: с машинным кодом — их видит касса, остальные — поломка базы или диска.

use std::fmt;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
pub enum Error {
    /// Отказ с кодом (`NO_SHIFT`, `PC_BUSY`, `NOT_FOUND`…): по нему касса решает, что показать
    Hall {
        code: &'static str,
        message: String,
    },
    Db(rusqlite::Error),
    Io(std::io::Error),
}

impl Error {
    pub fn hall(code: &'static str, message: impl Into<String>) -> Self {
        Self::Hall { code, message: message.into() }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Hall { message, .. } => f.write_str(message),
            Self::Db(e) => write!(f, "база: {e}"),
            Self::Io(e) => write!(f, "файл: {e}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::Db(e)
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}
