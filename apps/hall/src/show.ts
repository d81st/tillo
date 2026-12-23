import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { AgentHub } from './agents.js';
import { createHallServer, type HallServerOptions, type UiSource } from './api.js';
import { Backups } from './backup.js';
import { Cloud } from './cloud.js';
import { Db } from './db.js';
import { startDiscovery } from './discovery.js';
import { Hall } from './hall.js';
import type { Hardware, Sensors } from './protocol.js';
import { SimPc } from './sim.js';
import { Staff } from './staff.js';
import { listenMux } from './transport.js';
import { guard } from './errors.js';

/**
 * Живой зал без единого настоящего компьютера: касса на временной базе в памяти, 40 имитаторов ПК, тарифы, пакеты, бар,
 * брони, прошлые смены и открытая смена с вечером в разгаре. Ничего не сохраняется — после остановки всё пропадает.
 *
 * Два входа: разработка — `npm run playground` (playground.ts); показ владельцу клуба — ярлык «Касса Tillo — показ»,
 * то есть `TilloKassa.exe --demo` (main.ts). Настоящую кассу на том же компьютере показ не трогает: своя база, свой порт,
 * с сайтом не связан, на поиск кассы игровыми ПК не отвечает.
 */

export interface ShowOptions {
  /** 0 — любой свободный (проверки) */
  port: number;
  /** Адрес, который слушает касса; нет — все сети. Показ — только этот компьютер: пароли показа известны всем */
  host?: string;
  /** Экран кассы: из самого файла TilloKassa.exe или из каталога */
  ui?: UiSource;
  uiDir?: string;
  /** Пустая касса: первая настройка с нуля */
  empty?: boolean;
  /** Клуб с фирменным стилем: цвет и логотип (PNG), будто их прислал сайт */
  brand?: { accent: string; logo: Buffer };
  /** У части занятых компьютеров «пропал свет» — для кнопки «пауза всем отключившимся» */
  outage?: boolean;
  /** Связь с сайтом; без неё придуманные сессии не попадут в отчёты настоящего бизнеса */
  cloudUrl?: string;
  /** Файл базы вместо памяти */
  dbFile?: string;
  /** Отвечать игровым ПК на поиск кассы в сети: UDP-порт */
  discoveryPort?: number;
  /** Показ владельцу клуба: вход одной кнопкой, метка «Показ», на место доигравших садятся новые гости. Без этого — обычный вход */
  demo?: boolean;
}

export interface Show {
  port: number;
  hall: Hall;
  stop(): Promise<void>;
}

/** Железо как в настоящем клубе: общий зал попроще, VIP помощнее */
const hardware = (n: number): Hardware => ({ cpu: 'Intel(R) Core(TM) i5-12400F', gpu: n <= 30 ? 'NVIDIA GeForce RTX 2060 SUPER' : 'NVIDIA GeForce RTX 3060', ramMb: 16_384, disks: [{ name: 'Samsung SSD 980 1TB', gb: 1000 }] });
/** Показания: у VIP 4 забит пылью кулер видеокарты, у ПК 22 кончается место на диске */
const sensors = (n: number): Sensors => ({ gpu: n === 34 ? 91 : 48 + ((n * 7) % 23), disk: 38 + (n % 9), volumes: [{ name: 'C:', freeGb: n === 22 ? 9 : 180 + ((n * 13) % 240), gb: 931 }] });

export const SHOW_LOGINS = [
  { title: 'Войти кассиром', login: 'kassir', password: 'kassir-123' },
  { title: 'Войти администратором', login: 'admin', password: 'admin-123' },
];

const MIN = 60_000;
const HOUR = 60 * MIN;
const CASHIER = 'Дильшод';

const BAR: Array<[name: string, price: number, category: string, stock: number | null]> = [
  ['Кола 0,5', 10_000, 'Напитки', 48], ['Вода 0,5', 4_000, 'Напитки', 60], ['Энергетик 0,45', 18_000, 'Напитки', 24], ['Чай', 5_000, 'Напитки', null],
  ['Чипсы', 14_000, 'Снеки', 20], ['Семечки', 6_000, 'Снеки', 35], ['Сникерс', 9_000, 'Снеки', 30], ['Лапша', 12_000, 'Еда', 18], ['Хот-дог', 20_000, 'Еда', 3],
];

export async function startShow(o: ShowOptions): Promise<Show> {
  // Часы зала можно отвести назад: так в зале сразу есть сессии, начатые «полчаса назад»
  const clock = { shift: 0 };
  const now = () => Date.now() + clock.shift;
  const db = new Db(o.dbFile ?? ':memory:');
  const hall = new Hall(db, { now });
  const hub = new AgentHub(hall);
  const staff = new Staff(db, now);
  const cloud = o.cloudUrl ? new Cloud(db, hall, { url: o.cloudUrl, version: 'playground', machine: 'playground' }) : undefined;
  cloud?.attachStaff(staff);
  if (cloud) hub.onTopup = (guestId, amount) => cloud.createOnlineTopup(guestId, amount, 'гость с компьютера');
  // Копии базы живого зала — во временной папке; восстановление здесь не перезапускает (база в памяти)
  const backups = new Backups(db, join(tmpdir(), 'tillo-playground.db'), join(tmpdir(), 'tillo-playground-backups'), now, hall.tzOffsetMin);
  const options: HallServerOptions = { hall, hub, staff, cloud, ...(o.ui ? { ui: o.ui } : { uiDir: o.uiDir }), backups };
  const server = createHallServer(options);
  await new Promise<void>((resolve, reject) => {
    const net = listenMux(server, o.port, hall.tls, { host: o.host }, resolve);
    net.once('error', reject);
  });
  const port = (server.address() as AddressInfo).port;
  const discovery = o.discoveryPort ? await startDiscovery({ httpPort: port, club: () => hall.clubName, hall: () => hall.hallId, udpPort: o.discoveryPort }) : null;

  const sims: SimPc[] = [];
  /** Имитатор по номеру компьютера — чтобы «гость» мог сесть сам */
  const simOf = new Map<number, SimPc>();
  if (o.brand) {
    const hash = createHash('sha256').update(o.brand.logo).digest('hex').slice(0, 16);
    hall.setBrand({ mark: 'show', accent: o.brand.accent, logo: { hash, data: o.brand.logo.toString('base64') } });
  }
  if (!o.empty) await fill();
  // Имитаторы подключаются к уже работающему серверу, поэтому «это показ» он отвечает только теперь, когда зал заполнен:
  // по этой метке второй щелчок по ярлыку и проверка на Windows узнают, что показ готов
  if (o.demo) options.demo = { logins: SHOW_LOGINS };
  const timers = [
    setInterval(() => {
      guard('tick', () => {
        for (const s of hall.tick()) console.log(`Время вышло: ${s.pcName}`);
      });
    }, 1000),
  ];
  if (o.demo && !o.empty) timers.push(setInterval(() => void newGuest().catch(() => {}), 45_000));
  cloud?.start(5000);

  return {
    port,
    hall,
    stop: async () => {
      timers.forEach(clearInterval);
      for (const s of sims) s.close();
      await discovery?.close();
      await cloud?.stop();
      await hub.close();
      server.close();
      db.close();
    },
  };

  /** Продать гостю время от имени кассира: цена — по тарифу или пакету */
  async function seat(pcId: number, guestName: string, minutes: number | 'package' | null, card = false): Promise<void> {
    if (minutes === null) return void (await hall.startSession({ pcId, guestName, operator: CASHIER }));
    const purchase = minutes === 'package' ? { mode: 'package' as const, packageId: 1 } : { mode: 'time' as const, minutes };
    const { amount } = hall.quote(hall.zoneOf(pcId), purchase);
    await hall.startSession({ pcId, guestName, purchase, payment: card ? { card: amount } : { cash: amount }, operator: CASHIER });
  }

  function sellBar(items: Array<[productId: number, qty: number]>, sessionId?: number, card = false): void {
    const total = items.reduce((n, [id, qty]) => n + BAR[id - 1][1] * qty, 0);
    hall.bar.sell({ items: items.map(([productId, qty]) => ({ productId, qty })), payment: card ? { card: total } : { cash: total }, sessionId, operator: CASHIER });
  }

  /** Показ идёт час-два: зал не должен опустеть. Свободных мест всегда остаётся с запасом — их займёт тот, кто показывает */
  async function newGuest(): Promise<void> {
    const pcs = hall.snapshot();
    if (!hall.currentShift() || pcs.filter((p) => p.session).length >= 17) return;
    const free = pcs.filter((p, i) => i >= 14 && p.status === 'free' && !p.reservation && !p.nextBooking);
    const pc = free[Math.floor(Math.random() * free.length)];
    if (pc) await seat(pc.id, ['Жасур', 'Ислом', 'Лола', 'Санжар', ''][Math.floor(Math.random() * 5)], [60, 120, 60, 180][Math.floor(Math.random() * 4)], Math.random() < 0.4);
  }

  /** Две сданные смены: вчерашняя сошлась, позавчера была недостача — видно, как это выглядит у владельца */
  async function pastShifts(): Promise<void> {
    const ids = hall.snapshot().filter((p) => p.status === 'free').map((p) => p.id);
    for (const [days, guests, short, note] of [[2, 14, 12_000, 'сдача гостю, разберёмся'], [1, 19, 0, '']] as const) {
      clock.shift = -days * 24 * HOUR - 3 * HOUR;
      hall.openShift({ cashStart: 200_000, operator: CASHIER });
      for (let k = 0; k < guests; k++) {
        clock.shift += 7 * MIN;
        hall.tick();
        await seat(ids[(k * 5 + days) % ids.length], ['Азиз', '', 'Тимур', 'Лола', '', 'Rustam'][k % 6], [60, 120, 60, 180][k % 4], k % 3 === 0).catch(() => {});
        if (k % 4 === 0) sellBar([[1 + (k % 9), 1 + (k % 2)]]);
      }
      if (!short) hall.collectCash({ amount: 200_000, note: 'забрал владелец', operator: 'Шахзод' });
      // Последний гость доиграл — смену сдают
      clock.shift += 4 * HOUR;
      hall.tick();
      hall.closeShift({ cashCounted: hall.currentShift()!.cashExpected - short, note, operator: CASHIER });
    }
  }

  /** История связи: у ПК 7 плохой кабель, вчера на две минуты пропал коммутатор, под утро зал выключали */
  function pastBreaks(ids: number[]): void {
    const gone = (nums: number[], agoMin: number, forMs: number, ...guests: string[]) => {
      const at = Date.now() - agoMin * MIN;
      clock.shift = -agoMin * MIN + forMs;
      for (const [k, n] of nums.entries()) {
        hall.links.lost(ids[n - 1], at, false, guests[k]);
        hall.links.back(ids[n - 1]);
      }
    };
    gone([7], 3 * 1440 + 95, 50_000, 'Timur');
    gone([7], 2 * 1440 + 130, 25_000);
    gone([1, 2, 3, 4, 5, 6, 7, 8], 1440 + 170, 2 * MIN, 'Азиз', 'Лола', 'Rustam');
    gone([19], 1440 + 100, 15_000, 'Лола');
    // Сегодняшние — на карте зала: «обрывов: 3»
    gone([7], 18, 40_000);
    gone([7], 14, 30_000);
    gone([7], 9, 70_000, 'Sardor');
    clock.shift = 0;
  }

  async function fill(): Promise<void> {
    hall.setClubName('Arena');
    staff.create({ login: 'admin', name: 'Шахзод', password: 'admin-123', role: 'admin' });
    staff.create({ login: 'kassir', name: CASHIER, password: 'kassir-123', role: 'operator' });

    hall.setTariff({ hourlyRate: 12_000, bands: [{ from: 23 * 60, to: 8 * 60, hourlyRate: 9_000 }] });
    hall.setTariff({ zone: 'VIP', hourlyRate: 20_000, bands: [{ from: 23 * 60, to: 8 * 60, hourlyRate: 15_000 }] });
    hall.savePackage({ name: '3 часа', zone: '', minutes: 180, untilMinute: null, price: 30_000, saleFrom: null, saleTo: null });
    hall.savePackage({ name: '5 часов', zone: '', minutes: 300, untilMinute: null, price: 45_000, saleFrom: null, saleTo: null });
    hall.savePackage({ name: 'Ночь до 08:00', zone: '', minutes: null, untilMinute: 8 * 60, price: 35_000, saleFrom: 22 * 60, saleTo: 3 * 60 });
    hall.savePackage({ name: 'VIP 3 часа', zone: 'VIP', minutes: 180, untilMinute: null, price: 50_000, saleFrom: null, saleTo: null });

    // Список игр (имитаторы «ставят» CS2, Dota 2 и Minecraft) и запуски за неделю — для отчёта «какие игры запускают»
    const games = [
      hall.addGame({ name: 'Counter-Strike 2', category: 'Шутеры', kind: 'steam', launch: '730' }, 'Шахзод'),
      hall.addGame({ name: 'Dota 2', category: 'MOBA', kind: 'steam', launch: '570' }, 'Шахзод'),
      hall.addGame({ name: 'Minecraft', category: 'Песочницы', kind: 'exe', launch: 'C:\\Games\\Minecraft\\Minecraft.exe' }, 'Шахзод'),
    ];

    const ids: number[] = [];
    for (let i = 1; i <= 40; i++) {
      const zone = i <= 30 ? 'Общий' : 'VIP';
      const pc = hall.addPc({ name: i <= 30 ? `ПК ${i}` : `VIP ${i - 30}`, zone });
      ids.push(pc.id);
      // Три компьютера не подключаем: один без программы, два «выключены»
      if (i === 29) continue;
      const sim = new SimPc(`ws://127.0.0.1:${port}/agent`, { machine: `SIM-${i}`, version: 'sim', now, net: 'cable', sensors: sensors(i) });
      await sim.pair(pc.code);
      clock.shift = -3 * 24 * HOUR;
      hall.noteHardware(pc.id, hardware(i));
      // Из ПК 19 ночью вынули планку памяти
      clock.shift = -9 * HOUR;
      if (i === 19) hall.noteHardware(pc.id, { ...hardware(i), ramMb: 8192 });
      clock.shift = 0;
      // ПК 30: кабель выдернули, программа пробует по Wi-Fi — касса не принимает (Wi-Fi компьютерам выключен)
      if (i === 30) {
        sim.close();
        await new SimPc(`ws://127.0.0.1:${port}/agent`, { machine: `SIM-${i}`, version: 'sim', now, net: 'wifi' }).connect(sim.key!).catch(() => {});
        continue;
      }
      if (i === 28) {
        sim.close();
        continue;
      }
      sims.push(sim);
      simOf.set(i, sim);
    }
    hall.setService(ids[26], true, 'Шахзод');
    pastBreaks(ids);
    const weights = [9, 6, 2];
    for (let day = 0; day < 7; day++) {
      for (let g = 0; g < games.length; g++) {
        const n = weights[g] + ((day * 7 + g * 3) % 5);
        for (let k = 0; k < n; k++) hall.games.recordLaunch(games[g].id, ids[(day * 5 + k) % 30], Date.now() - day * 86_400_000 - k * 600_000);
      }
    }

    // Бар: у настоящей кассы каталог приходит с сайта, здесь — свой
    hall.bar.applyCatalog(BAR.map(([name, price, category, stock], i) => ({ id: i + 1, name, price, category, trackStock: stock !== null, stock: stock ?? 0 })));

    await pastShifts();

    // Вечер: смену открыли полтора часа назад, гости садились в разное время
    clock.shift = -90 * MIN;
    hall.openShift({ cashStart: 200_000, operator: CASHIER });
    const names = ['Азиз', 'Bek_07', 'Тимур', '', 'Sardor', 'Джавохир', '', 'Камила', 'Rustam', 'Шерзод', '', 'Отабек', 'Nodir', 'Мадина', 'Фаррух', ''];
    const plan: Array<[pc: number, agoMin: number, minutes: number | 'package' | null, card?: boolean]> = [
      [1, 85, 60], [2, 80, 120], [3, 70, 120, true], [5, 64, 180], [6, 58, 60], [8, 57, 'package'], [9, 50, 120, true], [11, 44, 60],
      [12, 40, null], [14, 36, 90], [15, 30, 60, true], [17, 26, 30], [18, 22, 120], [20, 15, 60], [21, 9, 180, true], [23, 4, 60],
      [31, 75, 120, true], [32, 48, 180], [34, 33, null], [36, 12, 60, true],
    ];
    let g = 0;
    // По порядку времени — чтобы журнал читался как настоящий вечер
    for (const [n, ago, what, card] of plan.sort((a, b) => b[1] - a[1])) {
      clock.shift = -ago * MIN;
      hall.tick();
      const pcId = ids[n - 1];
      const guestName = names[g++ % names.length];
      try {
        await seat(pcId, guestName, what, card);
      } catch (err) {
        console.log(`Не удалось посадить гостя за компьютер №${n}:`, (err as Error).message);
      }
    }
    // Один гость на паузе, один ушёл раньше — в смене уже есть возврат
    clock.shift = -6 * MIN;
    hall.tick();
    const open = hall.snapshot().filter((p) => p.session);
    const paused = open.find((p) => p.name === 'ПК 14');
    if (paused?.session) await hall.pauseSession(paused.session.id, CASHIER);
    const left = open.find((p) => p.name === 'ПК 18');
    if (left?.session) await hall.stopSession(left.session.id, { refundTo: 'cash', operator: CASHIER });
    // Гости с балансом: кто-то пополнил на кассе, кто-то сел сам по логину и ПИН
    clock.shift = -40 * MIN;
    hall.setBonusTiers([{ from: 50_000, percent: 10 }, { from: 100_000, percent: 20 }]);
    const guest = (name: string, phone: string, login: string | null, pin: string, topup: number, card = false) => {
      const g = hall.guests.add({ name, phone, login, pin });
      if (topup) hall.topUpGuest(g.id, { payment: card ? { card: topup } : { cash: topup }, operator: CASHIER });
      return g;
    };
    guest('Азиз', '+998901230001', 'aziz', '1234', 50_000);
    const bek = guest('Бек', '+998901230007', 'bek07', '7777', 30_000, true);
    guest('Камила', '+998935550011', null, '', 20_000);
    guest('Сардор', '', 'sardor', '2468', 8_000);
    guest('Мадина', '+998977770022', 'madina', '', 0);
    // Чеки бара за смену: часть — к компьютеру гостя
    const inHall = hall.snapshot().filter((p) => p.session && !p.session.guestId);
    sellBar([[1, 2], [7, 1]], inHall[0]?.session?.id);
    sellBar([[3, 1]], inHall[2]?.session?.id, true);
    clock.shift = -30 * MIN;
    sellBar([[2, 1], [6, 2]], inHall[4]?.session?.id);
    clock.shift = -25 * MIN;
    // Бек платит за два часа с баланса у кассира; Сардор садится сам за ПК 7
    await hall.startSession({ pcId: ids[9], guestId: bek.id, purchase: { mode: 'time', minutes: 120 }, payment: { balance: hall.quote('Общий', { mode: 'time', minutes: 120 }).amount }, operator: CASHIER }).catch((err: Error) => console.log('Бек:', err.message));
    clock.shift = -12 * MIN;
    const self = await simOf.get(7)?.login('sardor', '2468');
    if (!self?.ok) console.log('Сардор не смог сесть сам:', self?.message);

    // Брони (тетрадь администратора): ближайшая — компания в VIP, дальше — вечер и завтра
    clock.shift = 0;
    const hour = Math.ceil((Date.now() + 40 * MIN) / HOUR) * HOUR;
    const vip = [37, 38, 39].map((n) => ids[n]);
    const book = (pcIds: number[], from: number, hours: number, guestName: string, phone: string, note = '') => hall.createBooking({ pcIds, from, to: from + hours * HOUR, guestName, phone, note, operator: CASHIER });
    book(vip, hour, 2, 'Команда Сардора', '+998901112233', 'CS2, пятеро — двое сядут рядом');
    book([ids[0]], hour + HOUR, 3, 'Отабек', '+998935554477');
    book([ids[12], ids[15]], hour + 2 * HOUR, 2, 'Нигора', '+998971234567');
    book(vip, hour + 24 * HOUR, 4, 'День рождения', '+998909998877', 'предоплату взяли на баланс');

    hall.tick();
    // Посмотреть «пауза всем отключившимся»: у части занятых компьютеров «пропал свет»
    if (o.outage) for (const n of [1, 2, 3, 5, 31]) simOf.get(n)?.close();
  }
}
