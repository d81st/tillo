//! Номера строк базы — у каждой таблицы свой тип. Все они — просто числа, и раньше сессию можно было передать туда, где ждут гостя:
//! деньги ушли бы не тому, а программа ничего бы не заметила. Теперь такое не собирается.

use std::fmt;

use rusqlite::ToSql;
use rusqlite::types::{FromSql, FromSqlResult, ToSqlOutput, ValueRef};
use serde::{Deserialize, Serialize};

macro_rules! ids {
    ($($(#[$about:meta])* $name:ident)*) => {$(
        $(#[$about])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
        #[serde(transparent)]
        pub struct $name(pub i64);

        impl From<i64> for $name {
            fn from(n: i64) -> Self {
                Self(n)
            }
        }
        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                self.0.fmt(f)
            }
        }
        impl ToSql for $name {
            fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
                self.0.to_sql()
            }
        }
        impl FromSql for $name {
            fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
                i64::column_result(v).map(Self)
            }
        }
    )*};
}

ids! {
    PcId
    SessionId
    GuestId
    ShiftId
    BookingId
    /// Движение по балансу гостя
    OpId
    /// Чек бара
    SaleId
    /// Товар каталога сайта
    ProductId
    PackageId
    GameId
    StaffId
    /// Заявка на онлайн-пополнение: номер — с сайта
    TopupId
}
