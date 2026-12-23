//! Время в том виде, в каком его пишет сайт (`2026-12-22T14:30:05.120Z`) и в каком оно стоит в именах копий.

use jiff::Timestamp;

fn at(ms: i64) -> Timestamp {
    // Дальше 9999 года у кассы дат нет
    Timestamp::from_millisecond(ms).unwrap_or(Timestamp::UNIX_EPOCH)
}

pub fn iso(ms: i64) -> String {
    at(ms).strftime("%Y-%m-%dT%H:%M:%S.%3fZ").to_string()
}

/// `None` — не дата
pub fn parse_iso(s: &str) -> Option<i64> {
    s.parse::<Timestamp>().ok().map(Timestamp::as_millisecond)
}

/// `20261120-143005` — по часам клуба: `tz` минут от UTC
pub fn stamp(ms: i64, tz: i64) -> String {
    at(ms + tz * 60_000).strftime("%Y%m%d-%H%M%S").to_string()
}

/// `2026-12-22 19:30:05` — для журнала, по часам клуба
pub fn clock(ms: i64, tz: i64) -> String {
    at(ms + tz * 60_000).strftime("%Y-%m-%d %H:%M:%S").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn there_and_back() {
        for ms in [0, 951_782_400_123, 1_798_000_000_999, 4_102_444_799_999] {
            assert_eq!(parse_iso(&iso(ms)), Some(ms), "{}", iso(ms));
        }
        assert_eq!(iso(1_797_949_805_120), "2026-12-22T14:30:05.120Z");
        assert_eq!(stamp(1_797_949_805_120, 300), "20261222-193005");
        assert_eq!(clock(1_797_949_805_120, 300), "2026-12-22 19:30:05");
        assert_eq!(parse_iso("2026-12-22T19:30:05+05:00"), parse_iso("2026-12-22T14:30:05Z"));
        for bad in ["", "завтра", "2026-02-30T00:00:00Z", "2026-12-22", "2026-12-22T25:00:00Z"] {
            assert_eq!(parse_iso(bad), None, "{bad}");
        }
    }
}
