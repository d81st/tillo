//! Расчёт времени и денег — те же правила, что в `apps/hall/src/billing.ts`: начатая минута оплачивается, паузы не
//! считаются, сумма округляется вверх до 100 сум, цена часа зависит от времени суток и дня недели.
//!
//! Все деньги и моменты — целые `i64` (сумы и миллисекунды). До округления сумма хранится дробью [`Cost`], поэтому
//! округлять можно только один раз и точно — как в TypeScript, где на 6000 делят в самом конце.

use serde::{Deserialize, Serialize};

pub const ROUND_TO: i64 = 100;
pub const MINUTE: i64 = 60_000;
pub const DAY_MINUTES: i64 = 1440;
/// Знаменатель [`Cost`]: 60 минут часа × 100 процентов
const COST_DEN: i64 = 6000;

/// Цена часа в части суток: минуты от полуночи `[from, to)`. `from > to` — через полночь (22:00–08:00)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Band {
    pub from: i64,
    pub to: i64,
    pub hourly_rate: i64,
    /// Дни недели: 0 — воскресенье … 6 — суббота; пусто — каждый день. Промежуток через полночь принадлежит
    /// дню своего начала: «пт 22:00–08:00» — это и ночь на субботу
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub days: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tariff {
    pub zone: String,
    pub hourly_rate: i64,
    pub bands: Vec<Band>,
    /// Скидка гостя, % (0–100); запоминается в сессии вместе с тарифом
    #[serde(default, skip_serializing_if = "none")]
    pub discount_pct: i64,
}

#[expect(clippy::trivially_copy_pass_by_ref, reason = "так зовёт serde")]
fn none(discount: &i64) -> bool {
    *discount == 0
}

/// Отрезок игры (мс). Пауза закрывает отрезок, продолжение открывает новый; `to: None` — ещё играет
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Segment {
    pub from: i64,
    pub to: Option<i64>,
}

impl Segment {
    fn len(&self, now: i64) -> i64 {
        (self.to.unwrap_or(now) - self.from).max(0)
    }
}

/// Стоимость до округления — точная дробь, а не число с запятой
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Cost(i64);

impl Cost {
    /// Сколько взять с гостя: вверх до 100 сум
    pub fn rounded(self) -> i64 {
        if self.0 <= 0 { 0 } else { div_ceil(self.0, COST_DEN * ROUND_TO) * ROUND_TO }
    }
}

/// Деление вверх для положительных чисел
fn div_ceil(a: i64, b: i64) -> i64 {
    a / b + i64::from(a % b > 0)
}

pub fn round_up(amount: i64) -> i64 {
    if amount <= 0 { 0 } else { div_ceil(amount, ROUND_TO) * ROUND_TO }
}

/// `percent` процентов от суммы, вверх до 100 сум
pub fn round_up_percent(amount: i64, percent: i64) -> i64 {
    if amount <= 0 { 0 } else { div_ceil(amount * percent, 100 * ROUND_TO) * ROUND_TO }
}

/// Минута по часам клуба: день недели и минута суток. `tz` — смещение от UTC в минутах (Ташкент: +300)
#[derive(Debug, Clone, Copy)]
struct Slot {
    minute: i64,
    dow: i64,
}

fn local_minute(ms: i64, tz: i64) -> i64 {
    ms.div_euclid(MINUTE) + tz
}

fn slot(local: i64) -> Slot {
    // 01.01.1970 — четверг
    Slot { minute: local.rem_euclid(DAY_MINUTES), dow: (local.div_euclid(DAY_MINUTES) + 4).rem_euclid(7) }
}

pub fn minute_of_day(ms: i64, tz: i64) -> i64 {
    local_minute(ms, tz).rem_euclid(DAY_MINUTES)
}

fn in_range(from: i64, to: i64, minute: i64) -> bool {
    if from <= to { minute >= from && minute < to } else { minute >= from || minute < to }
}

impl Band {
    fn applies(&self, s: Slot) -> bool {
        if !in_range(self.from, self.to, s.minute) {
            return false;
        }
        // Ночная часть промежутка через полночь (до `to`) — продолжение вчерашнего дня
        let owner = if self.from > self.to && s.minute < self.to { (s.dow + 6) % 7 } else { s.dow };
        self.days.is_empty() || self.days.iter().any(|d| i64::from(*d) == owner)
    }
}

impl Tariff {
    /// Доля цены, которую платит гость: без скидки 100, со скидкой 10 % — 90
    fn share(&self) -> i64 {
        100 - self.discount_pct.clamp(0, 100)
    }

    /// Первый подходящий промежуток, иначе обычная цена
    fn rate(&self, s: Slot) -> i64 {
        self.bands.iter().find(|b| b.applies(s)).map_or(self.hourly_rate, |b| b.hourly_rate)
    }

    /// Цена часа в момент `ms` по часам клуба
    pub fn rate_at(&self, ms: i64, tz: i64) -> i64 {
        self.rate(slot(local_minute(ms, tz)))
    }

    /// Сколько стоят `minutes` минут подряд с момента `from`
    pub fn cost_of_minutes(&self, from: i64, minutes: i64, tz: i64) -> Cost {
        let start = local_minute(from, tz);
        let rates: i64 = (0..minutes).map(|i| self.rate(slot(start + i))).sum();
        Cost(rates * self.share())
    }

    /// Цена купленного времени
    pub fn price_for_minutes(&self, from: i64, minutes: i64, tz: i64) -> i64 {
        self.cost_of_minutes(from, minutes, tz).rounded()
    }

    /// Сколько минут можно сыграть на сумму (режим «по сумме»). Бесплатная минута деньги не тратит — предел `max`
    pub fn minutes_for_amount(&self, from: i64, amount: i64, tz: i64, max: i64) -> i64 {
        let budget = amount * COST_DEN;
        let start = local_minute(from, tz);
        let mut spent = 0;
        for n in 0..max {
            spent += self.rate(slot(start + n)) * self.share();
            if spent > budget {
                return n;
            }
        }
        max.max(0)
    }

    /// Сколько стоит сыгранное: каждая начатая минута игры — по цене того времени, когда она началась
    pub fn cost_of_play(&self, segments: &[Segment], now: i64, tz: i64) -> Cost {
        let total = played_minutes(segments, now);
        let (mut rates, mut k, mut before) = (0, 0, 0);
        for s in segments {
            let len = s.len(now);
            while k < total && k * MINUTE < before + len {
                rates += self.rate_at(s.from + (k * MINUTE - before), tz);
                k += 1;
            }
            before += len;
        }
        Cost(rates * self.share())
    }
}

pub fn played_ms(segments: &[Segment], now: i64) -> i64 {
    segments.iter().map(|s| s.len(now)).sum()
}

/// Сыгранные минуты: начатая минута оплачивается
pub fn played_minutes(segments: &[Segment], now: i64) -> i64 {
    let ms = played_ms(segments, now);
    if ms <= 0 { 0 } else { div_ceil(ms, MINUTE) }
}

/// Что куплено заранее: сумма и минуты. Без лимита — `None`
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Purchase {
    pub paid: i64,
    pub minutes: i64,
}

/// Сколько взять при завершении: сыграно целиком — купленная цена; ушёл раньше — сыгранное по тарифу, но не дороже
/// купленного; без лимита — сыгранное по тарифу
pub fn charge_for(bought: Option<Purchase>, tariff: &Tariff, segments: &[Segment], now: i64, tz: i64) -> i64 {
    let by_tariff = tariff.cost_of_play(segments, now, tz).rounded();
    match bought {
        None => by_tariff,
        Some(p) if played_minutes(segments, now) >= p.minutes => p.paid,
        Some(p) => p.paid.min(by_tariff),
    }
}

/// Сколько длится пакет: столько-то минут или до минуты суток («ночь до 08:00»)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PackageLength {
    Minutes(i64),
    Until(i64),
}

impl PackageLength {
    /// На сколько минут пакет, купленный сейчас
    pub fn minutes(self, now: i64, tz: i64) -> i64 {
        match self {
            Self::Minutes(m) => m,
            Self::Until(until) => match (until - minute_of_day(now, tz)).rem_euclid(DAY_MINUTES) {
                // Купили ровно в минуту окончания — это сутки вперёд, а не ноль минут
                0 => DAY_MINUTES,
                left => left,
            },
        }
    }
}

/// Продаётся ли пакет сейчас: минуты суток `[from, to)`; `None` — всегда
pub fn on_sale(window: Option<(i64, i64)>, now: i64, tz: i64) -> bool {
    window.is_none_or(|(from, to)| in_range(from, to, minute_of_day(now, tz)))
}

const DAY_NAMES: [&str; 7] = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

/// Дни для подписи: «Пн–Пт», «Сб, Вс»; каждый день — пусто. Неделя — с понедельника
pub fn days_label(days: &[u8]) -> String {
    if days.is_empty() || days.len() == 7 {
        return String::new();
    }
    let on = |i: usize| days.iter().any(|d| usize::from(*d) == (i + 1) % 7);
    let name = |i: usize| DAY_NAMES[(i + 1) % 7];
    let mut parts = Vec::new();
    let mut i = 0;
    while i < 7 {
        if !on(i) {
            i += 1;
            continue;
        }
        let from = i;
        while i < 7 && on(i) {
            i += 1;
        }
        if i - from >= 3 {
            parts.push(format!("{}–{}", name(from), name(i - 1)));
        } else {
            parts.extend((from..i).map(|d| name(d).to_owned()));
        }
    }
    parts.join(", ")
}

/// Дни по возрастанию без повторов; все семь — то же, что ни одного (каждый день)
pub fn normalize_days(days: &[u8]) -> Vec<u8> {
    let mut u = days.to_vec();
    u.sort_unstable();
    u.dedup();
    if u.len() == 7 { Vec::new() } else { u }
}
