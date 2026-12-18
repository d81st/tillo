import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentHub } from './agents.js';
import { createHallServer } from './api.js';
import { listenMux } from './transport.js';
import { Backups } from './backup.js';
import { Cloud } from './cloud.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { SimPc } from './sim.js';
import { Staff } from './staff.js';
import { startDiscovery } from './discovery.js';

/**
 * Живой зал для показа и проверки экрана кассы без единого настоящего компьютера:
 * касса на временной базе, 40 имитаторов ПК, тарифы, пакеты, открытая смена и вечер в разгаре.
 * Ничего не сохраняется — после остановки всё пропадает.
 *
 *   npm run playground        → http://localhost:4790, вход: admin / admin-123 или kassir / kassir-123
 *   PLAY_EMPTY=1              → пустая касса: первая настройка с нуля
 *   PLAY_OUTAGE=1             → у пяти занятых компьютеров «пропал свет» — для кнопки «пауза всем отключившимся»
 *   HALL_CLOUD_URL=http://…   → включить связь с сайтом. Без этого она выключена нарочно: придуманные сессии
 *                               живого зала не должны попасть в отчёты настоящего бизнеса
 */

const MIN = 60_000;
const port = Number(process.env.HALL_PORT ?? 4790);
const empty = process.env.PLAY_EMPTY === '1';

// Часы зала можно отвести назад: так в зале сразу есть сессии, начатые «полчаса назад»
const clock = { shift: 0 };
const now = () => Date.now() + clock.shift;

// HALL_DB — файл базы (для проверки «касса переехала на другой адрес»); по умолчанию — в памяти
const db = new Db(process.env.HALL_DB ?? ':memory:');
const hall = new Hall(db, { now });
const hub = new AgentHub(hall);
const staff = new Staff(db, now);
const uiDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'dist');
const cloud = process.env.HALL_CLOUD_URL ? new Cloud(db, hall, { url: process.env.HALL_CLOUD_URL, version: 'playground', machine: 'playground' }) : undefined;
cloud?.attachStaff(staff);
if (cloud) hub.onTopup = (guestId, amount) => cloud.createOnlineTopup(guestId, amount, 'гость с компьютера');
// Копии базы живого зала — во временной папке; восстановление здесь не перезапускает (база в памяти)
const backups = new Backups(db, join(tmpdir(), 'tillo-playground.db'), join(tmpdir(), 'tillo-playground-backups'), now, hall.tzOffsetMin);
const server = createHallServer({ hall, hub, staff, cloud, uiDir, backups });
const sims: SimPc[] = [];
/** Имитатор по номеру компьютера — чтобы «гость» мог сесть сам */
const simOf = new Map<number, SimPc>();

await new Promise<void>((resolve) => listenMux(server, port, hall.tls, {}, resolve));
// Поиск кассы в сети: программа ПК находит её сама. HALL_DISCOVERY_PORT — другой порт (проверки идут параллельно)
const discovery = await startDiscovery({ httpPort: port, club: () => hall.clubName, hall: () => hall.hallId, udpPort: Number(process.env.HALL_DISCOVERY_PORT ?? 4791) });

if (!empty) {
  hall.setClubName('Arena');
  staff.create({ login: 'admin', name: 'Шахзод', password: 'admin-123', role: 'admin' });
  staff.create({ login: 'kassir', name: 'Дильшод', password: 'kassir-123', role: 'operator' });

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
    const sim = new SimPc(`ws://127.0.0.1:${port}/agent`, { machine: `SIM-${i}`, version: 'sim', now, net: 'cable' });
    await sim.pair(pc.code);
    // ПК 30: кабель выдернули, программа пробует по Wi-Fi — касса не принимает (Wi-Fi компьютерам выключен)
    if (i === 30) {
      sim.close();
      await new SimPc(`ws://127.0.0.1:${port}/agent`, { machine: `SIM-${i}`, version: 'sim', now, net: 'wifi' }).connect(sim.key!).catch(() => {});
      continue;
    }
    // ПК 7: плохой кабель — за вечер связь обрывалась несколько раз
    if (i === 7) {
      for (let k = 0; k < 3; k++) {
        sim.close();
        await new Promise((r) => setTimeout(r, 50));
        await sim.connect();
      }
    }
    if (i === 28) {
      sim.close();
      continue;
    }
    sims.push(sim);
    simOf.set(i, sim);
  }
  hall.setService(ids[26], true, 'Шахзод');
  const weights = [9, 6, 2];
  for (let day = 0; day < 7; day++) {
    for (let g = 0; g < games.length; g++) {
      const n = weights[g] + ((day * 7 + g * 3) % 5);
      for (let k = 0; k < n; k++) hall.games.recordLaunch(games[g].id, ids[(day * 5 + k) % 30], Date.now() - day * 86_400_000 - k * 600_000);
    }
  }

  // Вечер: смену открыли полтора часа назад, гости садились в разное время
  clock.shift = -90 * MIN;
  hall.openShift({ cashStart: 200_000, operator: 'Дильшод' });
  const guests = ['Азиз', 'Bek_07', 'Тимур', '', 'Sardor', 'Джавохир', '', 'Камила', 'Rustam', 'Шерзод', '', 'Отабек', 'Nodir', 'Мадина', 'Фаррух', ''];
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
    const guestName = guests[g++ % guests.length];
    try {
      if (what === null) await hall.startSession({ pcId, guestName, operator: 'Дильшод' });
      else {
        const purchase = what === 'package' ? { mode: 'package' as const, packageId: 1 } : { mode: 'time' as const, minutes: what };
        const { amount } = hall.quote(hall.zoneOf(pcId), purchase);
        await hall.startSession({ pcId, guestName, purchase, payment: card ? { card: amount } : { cash: amount }, operator: 'Дильшод' });
      }
    } catch (err) {
      console.log(`Не удалось посадить гостя за компьютер №${n}:`, (err as Error).message);
    }
  }
  // Один гость на паузе, один ушёл раньше — в смене уже есть возврат
  clock.shift = -6 * MIN;
  hall.tick();
  const open = hall.snapshot().filter((p) => p.session);
  const paused = open.find((p) => p.name === 'ПК 14');
  if (paused?.session) await hall.pauseSession(paused.session.id, 'Дильшод');
  const left = open.find((p) => p.name === 'ПК 18');
  if (left?.session) await hall.stopSession(left.session.id, { refundTo: 'cash', operator: 'Дильшод' });
  // Гости с балансом: кто-то пополнил на кассе, кто-то сел сам по логину и ПИН
  clock.shift = -40 * MIN;
  hall.setBonusTiers([{ from: 50_000, percent: 10 }, { from: 100_000, percent: 20 }]);
  const guest = (name: string, phone: string, login: string | null, pin: string, topup: number, card = false) => {
    const g = hall.guests.add({ name, phone, login, pin });
    if (topup) hall.topUpGuest(g.id, { payment: card ? { card: topup } : { cash: topup }, operator: 'Дильшод' });
    return g;
  };
  guest('Азиз', '+998901230001', 'aziz', '1234', 50_000);
  const bek = guest('Бек', '+998901230007', 'bek07', '7777', 30_000, true);
  guest('Камила', '+998935550011', null, '', 20_000);
  guest('Сардор', '', 'sardor', '2468', 8_000);
  guest('Мадина', '+998977770022', 'madina', '', 0);
  clock.shift = -25 * MIN;
  // Бек платит за два часа с баланса у кассира; Сардор садится сам за ПК 7
  await hall.startSession({ pcId: ids[9], guestId: bek.id, purchase: { mode: 'time', minutes: 120 }, payment: { balance: hall.quote('Общий', { mode: 'time', minutes: 120 }).amount }, operator: 'Дильшод' }).catch((err: Error) => console.log('Бек:', err.message));
  clock.shift = -12 * MIN;
  const self = await simOf.get(7)?.login('sardor', '2468');
  if (!self?.ok) console.log('Сардор не смог сесть сам:', self?.message);

  clock.shift = 0;
  hall.tick();
  // Посмотреть «пауза всем отключившимся»: у части занятых компьютеров «пропал свет»
  if (process.env.PLAY_OUTAGE === '1') for (const n of [1, 2, 3, 5, 31]) simOf.get(n)?.close();
}

setInterval(() => {
  for (const s of hall.tick()) console.log(`Время вышло: ${s.pcName}`);
}, 1000);
cloud?.start(5000);

console.log(`Живой зал: http://localhost:${port}`);
console.log(empty ? 'Касса пустая — откройте адрес и пройдите первую настройку.' : `Вход: admin / admin-123 (администратор) или kassir / kassir-123 (кассир). Гости для входа с компьютера: aziz / 1234, bek07 / 7777. Компьютеров: ${hall.snapshot().length}, имитаторов на связи: ${sims.length}.`);

const stop = async () => {
  for (const s of sims) s.close();
  await discovery.close();
  await cloud?.stop();
  await hub.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
