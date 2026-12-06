import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { env } from '../config/env.js';
import { logger } from '../shared/logger/logger.js';
import * as schema from './schema.js';

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  // Managed Postgres (Supabase pooler) requires TLS; its CA is not in the Node bundle.
  ssl: env.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
  max: 10,
});

pool.on('error', (err) => {
  logger.error('Unexpected PG pool error', err);
});

export const db = drizzle(pool, { schema });
