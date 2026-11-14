import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall } from './hall.js';

/**
 * Запуск сервера зала. Пока это только связь с компьютерами и расчёт времени — экран кассы
 * появится на следующем этапе и будет работать на этом же порту.
 *
 *   HALL_DB    файл базы (по умолчанию ./hall.db)
 *   HALL_PORT  порт для компьютеров зала (по умолчанию 4780)
 */
const db = new Db(process.env.HALL_DB ?? 'hall.db');
const hall = new Hall(db);
const hub = new AgentHub(hall);
const port = await hub.listen(Number(process.env.HALL_PORT ?? 4780));

// Раз в секунду закрываются сессии, у которых вышло время
const timer = setInterval(() => {
  for (const s of hall.tick()) console.log(`Время вышло: ${s.pcName}, ${s.playedMinutes} мин, ${s.charge} сум`);
}, 1000);

console.log(`Сервер зала «${hall.clubName}» слушает компьютеры на порту ${port} (адрес для программы ПК: ws://<адрес кассы>:${port}/agent)`);

const stop = async () => {
  clearInterval(timer);
  await hub.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
