import { config } from './config.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { createApp } from './app.js';
import { startNotifier, stopNotifier } from './lib/notifier.js';

async function main() {
  if (config.autoMigrate) {
    try {
      await runMigrations(pool);
    } catch (err) {
      // Не роняем процесс: /api/health должен отвечать, а ошибка видна в логах и /api/health/db
      console.error('Auto-migration failed:', err instanceof Error ? err.message : err);
    }
  }

  const app = createApp({ logRequests: true });
  const server = app.listen(config.port, () => {
    console.log(`Backend listening on http://localhost:${config.port}`);
  });
  startNotifier();

  // Корректная остановка: дожидаемся текущих запросов и закрываем пул соединений
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down…`);
    stopNotifier();
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
