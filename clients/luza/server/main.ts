import { join } from 'node:path';
import { site } from './app.ts';

/** Настройки — из окружения: ключ в файлы не кладём */
const { TILLO_URL, TILLO_KEY, PORT = '4800', HTTPS, BEHIND_PROXY } = process.env;
if (!TILLO_URL || !TILLO_KEY) {
  console.error('Задайте TILLO_URL (адрес Tillo) и TILLO_KEY (ключ из «Настройки» → «API»)');
  process.exit(1);
}
site({ tilloUrl: TILLO_URL.replace(/\/$/, ''), tilloKey: TILLO_KEY, dist: join(import.meta.dirname, '../dist'), secure: HTTPS === '1', behindProxy: BEHIND_PROXY === '1' }).listen(Number(PORT), () =>
  console.log(`«Луза» работает: http://localhost:${PORT}`),
);
