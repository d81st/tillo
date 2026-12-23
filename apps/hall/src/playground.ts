import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startShow } from './show.js';

/**
 * Живой зал для разработки и проверки экрана кассы (show.ts — что в нём есть).
 *
 *   npm run playground        → http://localhost:4790, вход: admin / admin-123 или kassir / kassir-123
 *   PLAY_EMPTY=1              → пустая касса: первая настройка с нуля
 *   PLAY_OUTAGE=1             → у пяти занятых компьютеров «пропал свет» — для кнопки «пауза всем отключившимся»
 *   PLAY_BRAND=#a974ff        → клуб с фирменным стилем: этот цвет и логотип pc/scripts/club-logo.png на экранах ПК
 *   HALL_CLOUD_URL=http://…   → включить связь с сайтом. Без этого она выключена нарочно: придуманные сессии
 *                               живого зала не должны попасть в отчёты настоящего бизнеса
 *   HALL_DB=файл              → база в файле (для проверки «касса переехала на другой адрес»); по умолчанию — в памяти
 *   HALL_DISCOVERY_PORT       → другой порт поиска кассы в сети (проверки идут параллельно)
 */
const empty = process.env.PLAY_EMPTY === '1';
const show = await startShow({
  port: Number(process.env.HALL_PORT ?? 4790),
  uiDir: join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'dist'),
  empty,
  outage: process.env.PLAY_OUTAGE === '1',
  brand: process.env.PLAY_BRAND ? { accent: process.env.PLAY_BRAND, logo: readFileSync(fileURLToPath(new URL('../pc/scripts/club-logo.png', import.meta.url))) } : undefined,
  cloudUrl: process.env.HALL_CLOUD_URL,
  dbFile: process.env.HALL_DB,
  discoveryPort: Number(process.env.HALL_DISCOVERY_PORT ?? 4791),
});

console.log(`Живой зал: http://localhost:${show.port}`);
console.log(empty ? 'Касса пустая — откройте адрес и пройдите первую настройку.' : `Вход: admin / admin-123 (администратор) или kassir / kassir-123 (кассир). Гости для входа с компьютера: aziz / 1234, bek07 / 7777. Компьютеров: ${show.hall.snapshot().length}, имитаторов на связи: ${show.hall.snapshot().filter((p) => p.online).length}.`);

const stop = async () => {
  await show.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
