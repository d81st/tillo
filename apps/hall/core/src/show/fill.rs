//! Вечер придуманного клуба: сорок компьютеров, прошлые смены, гости, бар, брони и смена в разгаре. Время каждого действия залу
//! называют снаружи, поэтому и позавчерашняя смена, и «сел полчаса назад» записываются сразу, до того как касса открылась.

use crate::billing::Band;
use crate::errors::{Code, Error, Result};
use crate::hall::{
    Buy, By, GuestId, Hall, Item, LoggedIn, NewBooking, NewGame, NewGuest, NewPackage, NewSale, NewStaff, Part, Payment, PcId, PcStatus, Presence, Product,
    ProductId, Role, SessionId, Start, Switch, Tier,
};
use crate::protocol::{Disk, GameKind, Hardware, Sensors, Volume};

use super::LOGINS;

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const DAY: i64 = 24 * HOUR;
const CASHIER: &str = "Дильшод";
const BOSS: &str = "Шахзод";

const BAR: [(&str, i64, &str, Option<i64>); 9] = [
    ("Кола 0,5", 10_000, "Напитки", Some(48)),
    ("Вода 0,5", 4_000, "Напитки", Some(60)),
    ("Энергетик 0,45", 18_000, "Напитки", Some(24)),
    ("Чай", 5_000, "Напитки", None),
    ("Чипсы", 14_000, "Снеки", Some(20)),
    ("Семечки", 6_000, "Снеки", Some(35)),
    ("Сникерс", 9_000, "Снеки", Some(30)),
    ("Лапша", 12_000, "Еда", Some(18)),
    ("Хот-дог", 20_000, "Еда", Some(3)),
];

/// Что гость взял у кассира
#[derive(Clone, Copy)]
enum Want {
    Minutes(i64),
    Package,
    Unlimited,
}
use Want::{Minutes, Package, Unlimited};

/// Кто сидит сейчас: номер компьютера, сколько минут назад сел, что взял, картой ли
const EVENING: [(usize, i64, Want, bool); 20] = [
    (1, 85, Minutes(60), false),
    (2, 80, Minutes(120), false),
    (31, 75, Minutes(120), true),
    (3, 70, Minutes(120), true),
    (5, 64, Minutes(180), false),
    (6, 58, Minutes(60), false),
    (8, 57, Package, false),
    (9, 50, Minutes(120), true),
    (32, 48, Minutes(180), false),
    (11, 44, Minutes(60), false),
    (12, 40, Unlimited, false),
    (14, 36, Minutes(90), false),
    (34, 33, Unlimited, false),
    (15, 30, Minutes(60), true),
    (17, 26, Minutes(30), false),
    (18, 22, Minutes(120), false),
    (20, 15, Minutes(60), false),
    (36, 12, Minutes(60), true),
    (21, 9, Minutes(180), true),
    (23, 4, Minutes(60), false),
];
const NAMES: [&str; 16] =
    ["Азиз", "Bek_07", "Тимур", "", "Sardor", "Джавохир", "", "Камила", "Rustam", "Шерзод", "", "Отабек", "Nodir", "Мадина", "Фаррух", ""];

/// Железо как в настоящем клубе: общий зал попроще, VIP помощнее
fn hardware(number: usize) -> Hardware {
    let gpu = if number <= 30 { "NVIDIA GeForce RTX 2060 SUPER" } else { "NVIDIA GeForce RTX 3060" };
    let disks = vec![Disk { name: "Samsung SSD 980 1TB".to_owned(), gb: 1000 }];
    Hardware { cpu: "Intel(R) Core(TM) i5-12400F".to_owned(), gpu: gpu.to_owned(), ram_mb: 16_384, disks }
}

/// Показания: у VIP 4 забит пылью кулер видеокарты, у ПК 22 кончается место на диске
pub fn sensors(number: usize) -> Sensors {
    let n = i64::try_from(number).unwrap_or(0);
    let gpu = if number == 34 { 91 } else { 48 + n * 7 % 23 };
    let free_gb = if number == 22 { 9 } else { 180 + n * 13 % 240 };
    Sensors { gpu: Some(gpu), disk: Some(38 + n % 9), volumes: vec![Volume { name: "C:".to_owned(), free_gb, gb: 931 }] }
}

/// Компьютер зала и ключ, с которым к кассе подключится его имитатор
pub struct Seat {
    pub number: usize,
    pub key: String,
}

struct Evening<'a> {
    hall: &'a mut Hall,
    /// Когда показ начался
    now: i64,
    ids: Vec<PcId>,
}

fn by(now: i64, operator: &str) -> By<'_> {
    By { now, operator }
}

fn paid(card: bool, sum: i64) -> Payment {
    if card { Payment { card: sum, ..Payment::default() } } else { Payment { cash: sum, ..Payment::default() } }
}

/// Заполнить пустую кассу. Возвращает компьютеры, у которых есть программа
pub fn fill(hall: &mut Hall, now: i64) -> Result<Vec<Seat>> {
    let mut e = Evening { hall, now, ids: Vec::new() };
    e.club()?;
    let seats = e.computers()?;
    e.games()?;
    e.bad_cable()?;
    e.past_shifts()?;
    e.tonight()?;
    e.guests()?;
    e.bookings()?;
    e.hall.tick(now)?;
    // Экраны компьютеры получат, когда подключатся
    drop(e.hall.take_changed());
    Ok(seats)
}

impl Evening<'_> {
    fn pc(&self, number: usize) -> PcId {
        self.ids[number - 1]
    }

    fn club(&mut self) -> Result<()> {
        let (h, boss) = (&mut *self.hall, by(self.now, BOSS));
        h.set_club_name("Arena")?;
        for (l, name, role) in [(&LOGINS[1], BOSS, Role::Admin), (&LOGINS[0], CASHIER, Role::Operator)] {
            h.add_staff(boss, &NewStaff { login: l.login.to_owned(), name: name.to_owned(), password: l.password.to_owned(), role })?;
        }
        let night = |hourly_rate| Band { from: 23 * 60, to: 8 * 60, hourly_rate, days: vec![] };
        h.set_tariff(boss, "", 12_000, &[night(9_000)])?;
        h.set_tariff(boss, "VIP", 20_000, &[night(15_000)])?;
        let package = |name: &str, zone: &str, minutes, price| NewPackage {
            name: name.to_owned(),
            zone: zone.to_owned(),
            minutes,
            until_minute: None,
            price,
            sale_from: None,
            sale_to: None,
        };
        let till_morning =
            NewPackage { until_minute: Some(8 * 60), sale_from: Some(22 * 60), sale_to: Some(3 * 60), ..package("Ночь до 08:00", "", None, 35_000) };
        for p in
            [package("3 часа", "", Some(180), 30_000), package("5 часов", "", Some(300), 45_000), till_morning, package("VIP 3 часа", "VIP", Some(180), 50_000)]
        {
            h.save_package(boss, None, &p)?;
        }
        h.set_switch(boss, Switch::Screenshots, true)?;
        // Бар: у настоящей кассы каталог приходит с сайта
        let bar: Vec<Product> = (1..)
            .zip(BAR)
            .map(|(id, (name, price, category, stock))| Product {
                id: ProductId::from(id),
                name: name.to_owned(),
                price,
                category: category.to_owned(),
                track_stock: stock.is_some(),
                stock: stock.unwrap_or(0),
            })
            .collect();
        h.apply_catalog(&bar)
    }

    fn computers(&mut self) -> Result<Vec<Seat>> {
        let mut seats = Vec::new();
        for number in 1..=40 {
            let (name, zone) = if number <= 30 { (format!("ПК {number}"), "Общий") } else { (format!("VIP {}", number - 30), "VIP") };
            let pc = self.hall.add_pc(by(self.now, BOSS), &name, zone, "")?;
            self.ids.push(pc.id);
            // На 29-м программу ещё не поставили
            if number == 29 {
                continue;
            }
            let paired = self.hall.claim_code(self.now, &pc.pair.code, &format!("SIM-{number}"), "sim")?;
            let key = paired.ok_or_else(|| Error::hall(Code::Broken, "Код компьютера не подошёл"))?.key;
            self.hall.note_hardware(self.now - 3 * DAY, pc.id, hardware(number))?;
            // Из ПК 19 ночью вынули планку памяти
            if number == 19 {
                self.hall.note_hardware(self.now - 9 * HOUR, pc.id, Hardware { ram_mb: 8192, ..hardware(number) })?;
            }
            seats.push(Seat { number, key });
        }
        self.hall.set_service(by(self.now, BOSS), self.pc(27), true)?;
        Ok(seats)
    }

    /// Список игр и запуски за неделю — для отчёта «какие игры запускают»
    fn games(&mut self) -> Result<()> {
        let list = [
            ("Counter-Strike 2", "Шутеры", GameKind::Steam, "730", 9),
            ("Dota 2", "MOBA", GameKind::Steam, "570", 6),
            ("Minecraft", "Песочницы", GameKind::Exe, r"C:\Games\Minecraft\Minecraft.exe", 2),
        ];
        for (g, (name, category, kind, launch, often)) in (0i64..).zip(list) {
            let game =
                NewGame { name: name.to_owned(), category: category.to_owned(), kind, launch: launch.to_owned(), args: String::new(), zones: Vec::new() };
            let id = self.hall.save_game(by(self.now, BOSS), None, &game)?.game.id.into();
            for day in 0..7 {
                for (k, pc) in (0..often + (day * 7 + g * 3) % 5).zip(self.ids.iter().cycle().skip(usize::try_from(day * 5).unwrap_or(0))) {
                    self.hall.game_launched(self.now, *pc, id, Some(self.now - day * DAY - k * 10 * MIN))?;
                }
            }
        }
        Ok(())
    }

    /// Обрыв связи: был ли за компьютером гость, касса видит сама
    fn gone(&mut self, numbers: &[usize], at: i64, long: i64) -> Result<()> {
        for n in numbers {
            self.hall.link_lost(self.pc(*n), at, false)?;
            self.hall.link_back(at + long, self.pc(*n))?;
        }
        Ok(())
    }

    /// История связи: у ПК 7 плохой кабель
    fn bad_cable(&mut self) -> Result<()> {
        for (ago, sec) in [(3 * 1440 + 95, 50), (2 * 1440 + 130, 25), (18, 40), (14, 30)] {
            self.gone(&[7], self.now - ago * MIN, sec * 1000)?;
        }
        Ok(())
    }

    /// Посадить гостя от имени кассира: цена — по тарифу или пакету
    fn seat(&mut self, at: i64, pc: PcId, name: &str, want: Want, card: bool) -> Result<SessionId> {
        let buy = match want {
            Minutes(minutes) => Some(Buy::Time { minutes }),
            Package => Some(Buy::Package { package_id: self.hall.packages()?[0].id }),
            Unlimited => None,
        };
        let sum = buy.map(|b| self.hall.quote(&self.hall.zone_of(pc)?, None, b, at)).transpose()?.map_or(0, |b| b.amount);
        self.start(at, pc, name, None, buy, paid(card, sum))
    }

    fn start(&mut self, at: i64, pc_id: PcId, guest_name: &str, guest_id: Option<GuestId>, buy: Option<Buy>, payment: Payment) -> Result<SessionId> {
        let who = by(at, CASHIER);
        let start = self.hall.begin_start(who, &Start { pc_id, guest_name, guest_id, booking_id: None, ignore_booking: false, buy, payment }, true)?;
        Ok(self.hall.confirm_start(who, start)?.id)
    }

    fn sell(&mut self, at: i64, items: &[(usize, i64)], session_id: Option<SessionId>, card: bool) -> Result<()> {
        let total = items.iter().map(|(n, qty)| BAR[n - 1].1 * qty).sum();
        let items = (1..).zip(BAR).flat_map(|(id, _)| items.iter().filter(move |(n, _)| i64::try_from(*n) == Ok(id)).map(move |(_, qty)| (id, *qty)));
        let items = items.map(|(id, qty)| Item { product_id: ProductId::from(id), qty }).collect();
        self.hall.sell(by(at, CASHIER), &NewSale { items, payment: paid(card, total), session_id, guest_id: None }).map(drop)
    }

    /// Две сданные смены: вчерашняя сошлась, позавчера была недостача — видно, как это выглядит у владельца
    fn past_shifts(&mut self) -> Result<()> {
        for (days, guests, short, note) in [(2, 14, 12_000, "сдача гостю, разберёмся"), (1, 19, 0, "")] {
            let mut at = self.now - days * DAY - 3 * HOUR;
            self.hall.open_shift(by(at, CASHIER), 200_000)?;
            for k in 0..guests {
                at += 7 * MIN;
                self.hall.tick(at)?;
                let pc = self.pc(1 + (k * 5 + if days == 2 { 2 } else { 1 }) % 26);
                // Компьютер занят — гость ушёл, как в жизни
                drop(self.seat(at, pc, ["Азиз", "", "Тимур", "Лола", "", "Rustam"][k % 6], Minutes([60, 120, 60, 180][k % 4]), k % 3 == 0));
                if k % 4 == 0 {
                    self.sell(at, &[(1 + k % 9, if k % 2 == 0 { 1 } else { 2 })], None, false)?;
                }
            }
            if short == 0 {
                // На две минуты пропал коммутатор: сразу восемь компьютеров
                self.gone(&[1, 2, 3, 4, 5, 6, 7, 8], at, 2 * MIN)?;
                self.hall.collect_cash(by(at, BOSS), 200_000, "забрал владелец", false)?;
            }
            // Последний гость доиграл — смену сдают
            at += 4 * HOUR;
            self.hall.tick(at)?;
            let expected = self.hall.current_shift()?.map_or(0, |s| s.cash_expected);
            self.hall.close_shift(by(at, CASHIER), expected - short, note)?;
        }
        Ok(())
    }

    /// Вечер: смену открыли полтора часа назад, гости садились в разное время
    fn tonight(&mut self) -> Result<()> {
        self.hall.open_shift(by(self.now - 90 * MIN, CASHIER), 200_000)?;
        for ((number, ago, want, card), name) in EVENING.into_iter().zip(NAMES.into_iter().cycle()) {
            let at = self.now - ago * MIN;
            self.hall.tick(at)?;
            self.seat(at, self.pc(number), name, want, card)?;
        }
        // Один гость на паузе, один ушёл раньше — в смене уже есть возврат
        let at = self.now - 6 * MIN;
        self.hall.tick(at)?;
        let sits = |e: &Self, number| -> Result<Option<SessionId>> { Ok(e.sitting(at)?.into_iter().find(|s| s.0 == e.pc(number)).map(|s| s.1)) };
        if let Some(id) = sits(self, 14)? {
            self.hall.pause_session(by(at, CASHIER), id, None)?;
        }
        if let Some(id) = sits(self, 18)? {
            self.hall.stop_session(by(at, CASHIER), id, &Payment::default(), Some(Part::Cash))?;
        }
        Ok(())
    }

    /// Кто сейчас играет: компьютер и сессия
    fn sitting(&self, at: i64) -> Result<Vec<(PcId, SessionId)>> {
        let map = self.hall.map(at, |_| Presence::default())?;
        Ok(map.into_iter().filter(|p| matches!(p.status, PcStatus::Busy | PcStatus::Paused)).filter_map(|p| p.session.map(|s| (p.id, s.id))).collect())
    }

    /// Гости с балансом: кто-то пополнил на кассе, кто-то сел сам по логину и ПИН
    fn guests(&mut self) -> Result<()> {
        let at = self.now - 40 * MIN;
        self.hall.set_bonus_tiers(by(at, BOSS), &[Tier { from: 50_000, percent: 10 }, Tier { from: 100_000, percent: 20 }])?;
        let list = [
            ("Азиз", "+998901230001", Some("aziz"), "1234", 50_000, false),
            ("Бек", "+998901230007", Some("bek07"), "7777", 30_000, true),
            ("Камила", "+998935550011", None, "", 20_000, false),
            ("Сардор", "", Some("sardor"), "2468", 8_000, false),
            ("Мадина", "+998977770022", Some("madina"), "", 0, false),
        ];
        let mut bek = None;
        for (name, phone, login, pin, sum, card) in list {
            let guest =
                NewGuest { name: name.to_owned(), phone: phone.to_owned(), login: login.map(str::to_owned), pin: pin.to_owned(), referrer: String::new() };
            let id = self.hall.add_guest(by(at, CASHIER), &guest)?.id;
            if sum > 0 {
                self.hall.top_up(by(at, CASHIER), id, &paid(card, sum), "", true)?;
            }
            if name == "Бек" {
                bek = Some(id);
            }
        }
        // Чеки бара за смену: часть — к компьютеру гостя
        let sits: Vec<SessionId> = self.sitting(at)?.into_iter().map(|s| s.1).collect();
        self.sell(at, &[(1, 2), (7, 1)], sits.first().copied(), false)?;
        self.sell(at, &[(3, 1)], sits.get(2).copied(), true)?;
        self.sell(self.now - 30 * MIN, &[(2, 1), (6, 2)], sits.get(4).copied(), false)?;
        // Бек платит за два часа с баланса у кассира
        let (at, buy) = (self.now - 25 * MIN, Buy::Time { minutes: 120 });
        let sum = self.hall.quote("Общий", bek, buy, at)?.amount;
        self.start(at, self.pc(10), "", bek, Some(buy), Payment { balance: sum, ..Payment::default() })?;
        // Сардор садится сам за ПК 7
        let at = self.now - 12 * MIN;
        let pin = self.hall.guest_question(at, "sardor")?.check("2468");
        if let LoggedIn::Starting(start) = self.hall.begin_login(at, self.pc(7), &pin, false, true)? {
            self.hall.confirm_start(by(at, "гость"), start)?;
        }
        // И кабель снова отошёл — уже при нём
        self.gone(&[7], self.now - 9 * MIN, 70_000)
    }

    /// Брони (тетрадь администратора): ближайшая — компания в VIP, дальше — вечер и завтра
    fn bookings(&mut self) -> Result<()> {
        let hour = (self.now + 40 * MIN).div_euclid(HOUR) * HOUR + HOUR;
        let vip: &[usize] = &[38, 39, 40];
        let list = [
            (vip, hour, 2, "Команда Сардора", "+998901112233", "CS2, пятеро — двое сядут рядом"),
            (&[1], hour + HOUR, 3, "Отабек", "+998935554477", ""),
            (&[13, 16], hour + 2 * HOUR, 2, "Нигора", "+998971234567", ""),
            (vip, hour + DAY, 4, "День рождения", "+998909998877", "предоплату взяли на баланс"),
        ];
        for (numbers, from, hours, guest, phone, note) in list {
            let booking = NewBooking {
                pc_ids: numbers.iter().map(|n| self.pc(*n)).collect(),
                zone: String::new(),
                count: 0,
                from,
                to: from + hours * HOUR,
                guest_id: None,
                guest_name: guest.to_owned(),
                phone: phone.to_owned(),
                note: note.to_owned(),
            };
            self.hall.book(by(self.now, CASHIER), &booking)?;
        }
        Ok(())
    }
}
