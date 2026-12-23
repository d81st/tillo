//! Проверка пришедшего: сообщений компьютеров и запросов экрана. Проверенное — другой тип, чем пришедшее: [`Money`], [`Id`],
//! [`Text`] нельзя получить иначе, чем через разбор, поэтому «забыли проверить» здесь не бывает.
//!
//! Правила — те же, что у zod в TypeScript: длина текста — в знаках, число — целое и точное.

use std::marker::PhantomData;

use serde::de::value::MapAccessDeserializer;
use serde::de::{Deserialize, Deserializer, Error, MapAccess, Visitor};

/// Наибольшее целое, которое JavaScript хранит точно
const SAFE: i64 = 9_007_199_254_740_991;

struct IntVisitor;
impl Visitor<'_> for IntVisitor {
    type Value = i64;
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("целое число")
    }
    fn visit_i64<E: Error>(self, v: i64) -> Result<i64, E> {
        if v.abs_diff(0) <= SAFE.unsigned_abs() { Ok(v) } else { Err(E::custom("слишком большое число")) }
    }
    fn visit_u64<E: Error>(self, v: u64) -> Result<i64, E> {
        self.visit_i64(i64::try_from(v).map_err(E::custom)?)
    }
    #[expect(clippy::cast_possible_truncation, clippy::cast_precision_loss, reason = "проверено строкой выше: целое и в пределах SAFE")]
    fn visit_f64<E: Error>(self, v: f64) -> Result<i64, E> {
        if v.trunc() == v && v.abs() <= SAFE as f64 { Ok(v as i64) } else { Err(E::custom("не целое число")) }
    }
}

pub fn int<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
    d.deserialize_any(IntVisitor)
}

pub fn int_in<'de, D: Deserializer<'de>, const MIN: i64, const MAX: i64>(d: D) -> Result<i64, D::Error> {
    let v = int(d)?;
    if (MIN..=MAX).contains(&v) { Ok(v) } else { Err(D::Error::custom("число вне пределов")) }
}

pub fn int_opt<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
    int(d).map(Some)
}

/// Целое от нуля
pub fn natural<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
    int_in::<D, 0, SAFE>(d)
}

/// Целое или `null`; отсутствовать поле не может
pub fn int_null<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
    Ok(Option::<Int>::deserialize(d)?.map(|n| n.0))
}

/// Поле может отсутствовать, но если пришло — это именно объект
pub fn object<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    Obj::<T>::deserialize(d).map(|o| Some(o.0))
}

/// Список именно объектов
pub fn objects<'de, D: Deserializer<'de>, T: Deserialize<'de>, const MAX: usize>(d: D) -> Result<Vec<T>, D::Error> {
    Ok(list::<D, Obj<T>, MAX>(d)?.into_iter().map(|o| o.0).collect())
}

/// Целое как элемент списка
struct Int(i64);
impl<'de> Deserialize<'de> for Int {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        int(d).map(Int)
    }
}

pub fn list<'de, D: Deserializer<'de>, T: Deserialize<'de>, const MAX: usize>(d: D) -> Result<Vec<T>, D::Error> {
    let v = Vec::<T>::deserialize(d)?;
    if v.len() <= MAX { Ok(v) } else { Err(D::Error::custom("слишком длинный список")) }
}

pub fn ints<'de, D: Deserializer<'de>, const MAX: usize>(d: D) -> Result<Vec<i64>, D::Error> {
    Ok(list::<D, Int, MAX>(d)?.into_iter().map(|x| x.0).collect())
}

fn fits<E: Error>(s: String, min: usize, max: usize) -> Result<String, E> {
    let n = s.chars().count();
    if n >= min && n <= max { Ok(s) } else { Err(E::custom("длина текста")) }
}

pub fn text<'de, D: Deserializer<'de>, const MIN: usize, const MAX: usize>(d: D) -> Result<String, D::Error> {
    fits(String::deserialize(d)?, MIN, MAX)
}

pub fn text_opt<'de, D: Deserializer<'de>, const MAX: usize>(d: D) -> Result<Option<String>, D::Error> {
    text::<D, 0, MAX>(d).map(Some)
}

pub fn text_nullish<'de, D: Deserializer<'de>, const MAX: usize>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d)?.map(|s| fits(s, 0, MAX)).transpose().map(Some)
}

/// Пробелы по краям — как `String.trim` в JavaScript: с меткой порядка байтов, но без U+0085
pub fn trimmed<'de, D: Deserializer<'de>, const MIN: usize, const MAX: usize>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d)?;
    fits(trim(&s).to_owned(), MIN, MAX)
}

pub fn pair_code<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d)?;
    if s.len() == 6 && s.bytes().all(|b| b.is_ascii_digit()) { Ok(s) } else { Err(D::Error::custom("нужны шесть цифр")) }
}

/// Поле может отсутствовать, но если пришло — разбирается по-настоящему (для `Option<Option<T>>` `null` — это значение)
pub fn absent<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

/// Пробелы по краям — те же, что убирает `trim()` в JavaScript
pub fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// Целое в пределах
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Whole<const MIN: i64, const MAX: i64>(i64);

impl<const MIN: i64, const MAX: i64> Whole<MIN, MAX> {
    pub fn get(self) -> i64 {
        self.0
    }
}

impl<'de, const MIN: i64, const MAX: i64> Deserialize<'de> for Whole<MIN, MAX> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        int_in::<D, MIN, MAX>(d).map(Self)
    }
}

/// Номер строки базы — сразу своего типа: `Id<PcId>`, `Id<GuestId>`
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Id<T>(T);

impl<T> Id<T> {
    pub fn get(self) -> T {
        self.0
    }
}

impl<'de, T: From<i64>> Deserialize<'de> for Id<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        int_in::<D, 1, SAFE>(d).map(|n| Self(T::from(n)))
    }
}

pub type Money = Whole<0, 1_000_000_000>;
/// Минута суток; 1440 — конец
pub type Minute = Whole<0, 1440>;

/// Текст без пробелов по краям, длина — в пределах
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Text<const MIN: usize, const MAX: usize>(String);

impl<const MIN: usize, const MAX: usize> Text<MIN, MAX> {
    pub fn take(self) -> String {
        self.0
    }
}

impl<const MAX: usize> Default for Text<0, MAX> {
    fn default() -> Self {
        Self(String::new())
    }
}

impl<'de, const MIN: usize, const MAX: usize> Deserialize<'de> for Text<MIN, MAX> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        trimmed::<D, MIN, MAX>(d).map(Self)
    }
}

/// Текст как есть: пароль, список, путь
#[derive(Clone, PartialEq, Eq)]
pub struct Exact<const MIN: usize, const MAX: usize>(String);

impl<const MIN: usize, const MAX: usize> Exact<MIN, MAX> {
    pub fn take(self) -> String {
        self.0
    }
}

impl<const MAX: usize> Default for Exact<0, MAX> {
    fn default() -> Self {
        Self(String::new())
    }
}

/// Паролям в журнале не место
impl<const MIN: usize, const MAX: usize> std::fmt::Debug for Exact<MIN, MAX> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "«{} знаков»", self.0.chars().count())
    }
}

impl<'de, const MIN: usize, const MAX: usize> Deserialize<'de> for Exact<MIN, MAX> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        text::<D, MIN, MAX>(d).map(Self)
    }
}

/// Список не длиннее `MAX`
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Few<T, const MAX: usize>(Vec<T>);

impl<T, const MAX: usize> Few<T, MAX> {
    pub fn take(self) -> Vec<T> {
        self.0
    }
}

impl<T, const MAX: usize> Default for Few<T, MAX> {
    fn default() -> Self {
        Self(Vec::new())
    }
}

impl<'de, T: Deserialize<'de>, const MAX: usize> Deserialize<'de> for Few<T, MAX> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        list::<D, T, MAX>(d).map(Self)
    }
}

/// Именно объект `{…}`. Без этого serde разбирает структуру и из списка по порядку полей: `"payment": [1]` стал бы одним
/// сумом наличными
#[derive(Debug, Clone, Copy, Default)]
pub struct Obj<T>(pub T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Obj<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Fields<T>(PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for Fields<T> {
            type Value = Obj<T>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("объект")
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Obj<T>, A::Error> {
                T::deserialize(MapAccessDeserializer::new(map)).map(Obj)
            }
        }
        d.deserialize_map(Fields(PhantomData))
    }
}
