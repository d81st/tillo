import http from 'node:http';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { createServer } from './server.js';
import { ensureSuperadmin, isolationEnforced } from './core/lib/isolation.js';
import { setupTelegram } from './core/telegram/index.js';
import { startTelegramScheduler } from './core/telegram/index.js';
import { startDemoTicks } from './core/demo/index.js';
import { startFiscalWorker } from './core/payments/index.js';
import { reportFailure } from './core/alerts/index.js';

/**
 * Старый адрес после переезда: REDIRECT_TO=https://новый-адрес — сервис ничего не делает с базой
 * и отвечает только переадресацией (тот же путь на новом адресе). Закладки и установленные приложения не ломаются.
 */
function startRedirectOnly(target: string) {
  const base = target.replace(/\/$/, '');
  const server = http.createServer((req, res) => {
    // Проверка Render «жив ли сервис» — отвечаем сами, остальное — на новый адрес
    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, movedTo: base }));
      return;
    }
    res.writeHead(301, { Location: base + (req.url ?? '/'), 'Cache-Control': 'no-store' });
    res.end();
  });
  server.listen(config.port, () => console.log(`Redirect-only mode: all requests → ${base}`));
}

// Журнал некому читать (труба закрыта) — работаем без него: касса важнее строк в журнале
for (const out of [process.stdout, process.stderr]) out.on('error', () => {});

// Фоновая задача упала (сеть, база) — пишем в лог, но сервер продолжает отвечать
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err instanceof Error ? err.message : err);
  void reportFailure('фоновая задача', err);
});
// Непойманное исключение — процесс в неизвестном состоянии: сообщаем и выходим, Render поднимет сервер заново
let dying = false;
process.on('uncaughtException', (err) => {
  // Уже умираем, и упало снова (например, сам журнал) — выходим сразу: иначе ошибка порождает ошибку, и вместо перезапуска сервер
  // крутится на месте, занимая весь процессор и память (учебник, глава 69)
  if (dying) process.exit(1);
  dying = true;
  console.error('Uncaught exception:', err);
  void Promise.race([reportFailure('сервер остановился', err), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(1));
});

async function main() {
  const redirectTo = (process.env.REDIRECT_TO ?? '').trim();
  if (redirectTo) {
    startRedirectOnly(redirectTo);
    return;
  }
  // Проверка сборки (scripts/build-server.mjs): приложение складывается целиком — и всё, базу и порт не трогаем
  if (process.argv.includes('--check')) {
    await createServer().ready();
    process.exit(0);
  }
  // Telegram-бот для клиентов: вебхук и напоминания (без TELEGRAM_BOT_TOKEN — выключен). Не ждём: Telegram отвечает до секунды, а касса уже нужна
  void setupTelegram().catch((err) => console.error('Telegram setup failed:', err instanceof Error ? err.message : err));

  if (config.autoMigrate) {
    try {
      await runMigrations(pool);
    } catch (err) {
      // Не роняем процесс: /api/health должен отвечать, а ошибка видна в логах и /api/health/db
      console.error('Auto-migration failed:', err instanceof Error ? err.message : err);
      void reportFailure('миграция базы при запуске', err);
    }
  }

  await ensureSuperadmin().catch((err) => console.error('Superadmin bootstrap failed:', err instanceof Error ? err.message : err));
  if (!(await isolationEnforced())) {
    console.warn('ВНИМАНИЕ: роль базы данных обходит RLS (или проверка не удалась) — изоляция клубов не гарантирована, регистрация новых клубов в production отключена.');
  }

  startTelegramScheduler();
  startDemoTicks();
  // Фискальные чеки: очередь в виртуальную кассу (пока касса не подключена — пусто)
  startFiscalWorker();

  const server = createServer({ log: true });
  await server.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`Backend listening on http://localhost:${config.port}`);

  // Корректная остановка: дожидаемся текущих запросов и закрываем пул соединений
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down…`);
    // Соединение, которое освободилось уже после начала остановки (живой канал, последний ответ), само не закроется ещё минуту —
    // и вместо аккуратной остановки нас через 10 секунд обрывал бы запасной выход
    setInterval(() => server.server.closeIdleConnections(), 100).unref();
    void server.close().finally(() => {
      pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch(async (err) => {
  console.error('Fatal:', err);
  await Promise.race([reportFailure('сервер не запустился', err), new Promise((r) => setTimeout(r, 3000))]);
  process.exit(1);
});
