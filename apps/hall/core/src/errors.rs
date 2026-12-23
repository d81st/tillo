//! Ошибки зала: с машинным кодом — их видит касса, остальные — поломка базы или диска.

use std::fmt;

use crate::words::words;

/// Ошибка вместе с причинами: «служба не запустилась: IO error: Отказано в доступе (5)». Без них журнал ничего не объясняет
pub fn why(e: &(dyn std::error::Error + 'static)) -> String {
    let mut out = e.to_string();
    let mut next = e.source();
    while let Some(e) = next {
        let text = e.to_string();
        // Многие пишут причину и сами
        if !out.contains(&text) {
            out = format!("{out}: {text}");
        }
        next = e.source();
    }
    out
}

pub type Result<T> = std::result::Result<T, Error>;

words! {
    /// Код отказа: по нему экран кассы и программа ПК решают, что показать
    pub enum Code {
        Ambiguous = "AMBIGUOUS",
        AppRevoked = "APP_REVOKED",
        Auth = "AUTH",
        BadBackup = "BAD_BACKUP",
        BadCode = "BAD_CODE",
        BadCredentials = "BAD_CREDENTIALS",
        BadLogin = "BAD_LOGIN",
        Booked = "BOOKED",
        BookingClosed = "BOOKING_CLOSED",
        Broken = "BROKEN",
        Busy = "BUSY",
        Cert = "CERT",
        Cloud = "CLOUD",
        CloudDown = "CLOUD_DOWN",
        CloudError = "CLOUD_ERROR",
        CloudStaff = "CLOUD_STAFF",
        CodeBusy = "CODE_BUSY",
        ConfirmLarge = "CONFIRM_LARGE",
        CreditLimit = "CREDIT_LIMIT",
        Duplicate = "DUPLICATE",
        Expired = "EXPIRED",
        Forbidden = "FORBIDDEN",
        GuestBusy = "GUEST_BUSY",
        GuestOff = "GUEST_OFF",
        Internal = "INTERNAL",
        LastAdmin = "LAST_ADMIN",
        LicenseBad = "LICENSE_BAD",
        LicenseExpired = "LICENSE_EXPIRED",
        LicenseOld = "LICENSE_OLD",
        LicensePcs = "LICENSE_PCS",
        Locked = "LOCKED",
        NeedOnline = "NEED_ONLINE",
        NotActive = "NOT_ACTIVE",
        NotEnoughCash = "NOT_ENOUGH_CASH",
        NotFound = "NOT_FOUND",
        NotHallStaff = "NOT_HALL_STAFF",
        NotNewGuest = "NOT_NEW_GUEST",
        NotOnSale = "NOT_ON_SALE",
        NoBackups = "NO_BACKUPS",
        NoBalance = "NO_BALANCE",
        NoCloud = "NO_CLOUD",
        NoMac = "NO_MAC",
        NoPcs = "NO_PCS",
        NoSession = "NO_SESSION",
        NoShift = "NO_SHIFT",
        NoTariff = "NO_TARIFF",
        Offline = "OFFLINE",
        OnlineOff = "ONLINE_OFF",
        OutOfStock = "OUT_OF_STOCK",
        PaymentMismatch = "PAYMENT_MISMATCH",
        PcBooked = "PC_BOOKED",
        PcBusy = "PC_BUSY",
        PcNotFound = "PC_NOT_FOUND",
        PcNoAnswer = "PC_NO_ANSWER",
        PcOffline = "PC_OFFLINE",
        PcService = "PC_SERVICE",
        PricesFromSite = "PRICES_FROM_SITE",
        RateLimit = "RATE_LIMIT",
        ReferralPaid = "REFERRAL_PAID",
        ReleaseBad = "RELEASE_BAD",
        Reserved = "RESERVED",
        RulesRequired = "RULES_REQUIRED",
        SetupDone = "SETUP_DONE",
        ShiftOpen = "SHIFT_OPEN",
        ShotsOff = "SHOTS_OFF",
        ShotFailed = "SHOT_FAILED",
        ShotTimeout = "SHOT_TIMEOUT",
        Stopped = "STOPPED",
        TooLittle = "TOO_LITTLE",
        TopupMin = "TOPUP_MIN",
        Unlimited = "UNLIMITED",
        Validation = "VALIDATION",
        WakeFailed = "WAKE_FAILED",
        WrongZone = "WRONG_ZONE",
    }
}

#[derive(Debug)]
pub enum Error {
    /// Отказ: что-то не так с просьбой, а не с кассой
    Hall {
        code: Code,
        message: String,
    },
    Db(rusqlite::Error),
    Io(std::io::Error),
}

impl Error {
    pub fn hall(code: Code, message: impl Into<String>) -> Self {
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
