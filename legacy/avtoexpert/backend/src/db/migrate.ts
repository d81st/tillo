import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { logger } from '../shared/logger/logger.js';
import { db } from './index.js';

/** `backend/drizzle`, resolved from both `src/db` and `dist/db`. */
const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../drizzle',
);

/** Applies pending migrations from `backend/drizzle` (same journal as drizzle-kit). */
export async function runMigrations(): Promise<void> {
  logger.info('Applying database migrations', { migrationsFolder });
  await migrate(db, { migrationsFolder });
  logger.info('Database migrations are up to date');
}
