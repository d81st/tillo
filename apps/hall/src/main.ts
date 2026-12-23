import { mkdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentHub } from './agents.js';
import { createHallServer } from './api.js';
import { Cloud } from './cloud.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { RELEASE_PUBLIC_KEY } from './keys.js';
import { Updates } from './updates.js';
import { Staff } from './staff.js';
import { startDiscovery } from './discovery.js';
import { listenMux, portIsFree } from './transport.js';
import { fileSealer } from './secrets.js';
import { applyPendingRestore, Backups } from './backup.js';
import { trustSystem } from './trust.js';
import { startWatchProcess } from './watch.js';
import { attachLog, resolveHome } from './home.js';
import { seaUi } from './sea.js';
import { runDemo } from './show.run.js';
import { guard } from './errors.js';

// Установленная касса работает без окна: база, копии и журнал — в папке --home (home.ts)
const home = resolveHome(process.argv, process.env);
if (home.logFile) attachLog(home.logFile);

// Сторож — до открытия базы: сам кассу не держит, только поднимает её заново

/**
 * Запуск кассы: сервер зала, связь с компьютерами и экран администратора — на одном порту.
 *
 *   HALL_DB    файл базы (по умолчанию ./hall.db)
 *   HALL_PORT  порт (по умолчанию 4780): экран кассы — http://localhost:4780 (по сети — https), компьютеры — wss://…:4780/agent
 *   HALL_CLOUD_URL  адрес сайта Tillo (по умолчанию https://tillo.onrender.com)
 *   HALL_BACKUP_DIR куда класть копии базы (по умолчанию папка backups рядом с базой; лучше — второй диск)
 *   --watch    сторож: касса поднимается снова после падения, закрытия и постановки копии базы
 *   --home <папка>  установленная касса: hall.db, копии (или папка из kassa.json) и журнал kassa.log — там
 *   --demo     показ: живой зал с придуманными гостями вместо настоящей кассы (show.ts); базу и порт кассы не трогает
 *   Компьютеры зала находят кассу сами: она отвечает на поиск в сети (UDP 4791)
 */
if (process.argv.includes('--demo')) {
  void runDemo();
} else if (process.argv.includes('--watch')) {
  void startWatchProcess().then((r) => process.exit(r === 'gave-up' ? 1 : 0));
} else {
  void startKassa();
}

async function startKassa(): Promise<void> {
  trustSystem();
  const port = Number(process.env.HALL_PORT ?? 4780);
  // Сначала порт, потом база: вторая касса, запущенная по ошибке, не должна трогать базу первой
  if (!(await portIsFree(port))) {
    console.error(`Порт ${port} занят — касса уже запущена?`);
    process.exit(1);
  }
  const { dbPath, backupDir } = home;
  // Администратор выбрал копию базы — ставим её до открытия базы (текущая перед этим тоже сохраняется)
  // Первый запуск после установки: папки базы ещё нет
  mkdirSync(dirname(dbPath), { recursive: true });
  let restored: string | null = null;
  try {
    restored = applyPendingRestore(dbPath, backupDir);
  } catch (err) {
    // Касса должна открыться в любом случае — на прежней базе
    console.error('[backup] копия базы не поставлена, работаем на прежней:', (err as Error).message);
  }
  if (restored) console.log(`Поставлена копия базы: ${restored}`);
  const db = new Db(dbPath);
  const hall = new Hall(db);
  // Сколько касса стояла выключенной — в историю связи
  hall.links.started(!!restored);
  const hub = new AgentHub(hall);
  // Выпуски программы ПК: папка updates рядом с базой (два файла от сборки: .exe и .release.json); раздаём только с верной подписью
  hall.attachUpdates(new Updates(join(dirname(dbPath), 'updates'), RELEASE_PUBLIC_KEY));
  const staff = new Staff(db);
  // Экран кассы: из самого файла (TilloKassa.exe) или из каталога app/dist рядом с программой
  const ui = seaUi();
  const uiDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'dist');
  // Ключ кассы для сайта в базе закрыт ключом из файла рядом с базой: копия базы без файла его не раскрывает
  const cloud = new Cloud(db, hall, { url: process.env.HALL_CLOUD_URL, version: '0.1.0', machine: hostname(), sealer: fileSealer(join(dirname(dbPath), 'kassa.secret')) });
  cloud.attachStaff(staff);
  // Гость пополняет баланс с экрана компьютера — ссылку на оплату даёт сайт
  hub.onTopup = (guestId, amount) => cloud.createOnlineTopup(guestId, amount, 'гость с компьютера');
  const backups = new Backups(db, dbPath, backupDir, Date.now, hall.tzOffsetMin);
  // Копия раз в день: при запуске и потом раз в час проверяем, была ли сегодня
  const daily = () => {
    try {
      const made = backups.ensureDaily();
      if (made) console.log(`Копия базы: ${made.name}`);
    } catch (err) {
      console.error('[backup] копия базы не получилась:', (err as Error).message);
    }
  };
  daily();
  const backupTimer = setInterval(daily, 60 * 60_000);
  backupTimer.unref();
  // Перезапуск ради копии: касса закрывается с кодом 0. Сторож (--watch) поднимает её уже с копией
  const server = createHallServer({ hall, hub, staff, cloud, ...(ui ? { ui } : { uiDir }), backups, restart: () => void stop() });

  // Раз в секунду закрываются сессии, у которых вышло время
  const timer = setInterval(() => {
    guard('tick', () => {
      for (const s of hall.tick()) console.log(`Время вышло: ${s.pcName}, ${s.playedMinutes} мин, ${s.charge} сум`);
    });
  }, 1000);

  // Один порт: с этого компьютера — открытое соединение, по сети — только шифрованное (transport.ts)
  listenMux(server, port, hall.tls, {}, () => {
    console.log(`Касса «${hall.clubName}»: экран — http://localhost:${port} (с других устройств — https://<адрес кассы>:${port}), компьютеры зала — wss://<адрес кассы>:${port}/agent`);
    console.log(`Отпечаток сертификата кассы: ${hall.tlsFingerprint}`);
    cloud.start();
    // Программы игровых ПК находят кассу в сети сами (UDP 4791)
    void startDiscovery({ httpPort: port, club: () => hall.clubName, hall: () => hall.hallId });
    if (staff.isEmpty()) console.log('Сотрудников ещё нет: откройте экран кассы на этом компьютере и пройдите первую настройку.');
  });

  const stop = async () => {
    clearInterval(timer);
    await cloud.stop();
    await hub.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}
