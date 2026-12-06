import { buildApp } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { logger } from './shared/logger/logger.js';

if (env.AUTO_MIGRATE) {
  try {
    await runMigrations();
  } catch (error) {
    // Keep the process (and /health) alive so the failure is visible in logs.
    logger.error('Auto-migration failed', error);
  }
}

const app = buildApp();

const server = app.listen(env.PORT, () => {
  logger.info(`Server running on port ${env.PORT}`);
  logger.info(`Environment: ${env.NODE_ENV}`);
});

// Finish in-flight requests, then release the DB pool.
let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal} received, shutting down`);
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
