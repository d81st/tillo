import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const bool = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false', '1', '0'])
    .default(defaultValue)
    .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  /** TLS for the DB connection (required for Supabase / managed Postgres). */
  DATABASE_SSL: bool('false'),
  /** Apply pending Drizzle migrations on server start. */
  AUTO_MIGRATE: bool('false'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  CORS_ORIGIN: z.string().optional(),
  UPLOAD_DIR: z.string().optional(),
  TEMPLATE_DIR: z.string().optional(),
  /** Directory with the built frontend; served by Express when it exists. */
  STATIC_DIR: z.string().optional(),
  /** Where photos and the template live: local disk or a Supabase Storage bucket. */
  STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_BUCKET: z.string().default('avtoexpert'),
});

const parsed = envSchema.parse(process.env);

if (
  parsed.STORAGE_DRIVER === 'supabase' &&
  (!parsed.SUPABASE_URL || !parsed.SUPABASE_SERVICE_ROLE_KEY)
) {
  throw new Error(
    'STORAGE_DRIVER=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY',
  );
}

/**
 * Allowed CORS origins. Production requires an explicit list (comma-separated);
 * on Render the service's own URL is used when CORS_ORIGIN is not set.
 * Development reflects any origin for convenience.
 */
function resolveCorsOrigin(): string[] | boolean {
  const raw = parsed.CORS_ORIGIN ?? process.env.RENDER_EXTERNAL_URL;
  if (raw) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (parsed.NODE_ENV === 'production') {
    throw new Error(
      'CORS_ORIGIN is required in production (comma-separated list of allowed origins)',
    );
  }
  return parsed.NODE_ENV === 'development';
}

const uploadDir = parsed.UPLOAD_DIR ?? path.resolve(process.cwd(), 'uploads');
const templateDir =
  parsed.TEMPLATE_DIR ?? path.resolve(process.cwd(), 'templates');

export const env = {
  ...parsed,
  CORS_ORIGIN: resolveCorsOrigin(),
  UPLOAD_DIR: uploadDir,
  TEMPLATE_DIR: templateDir,
  PHOTOS_DIR: path.join(uploadDir, 'photos'),
  STATIC_DIR: parsed.STATIC_DIR ?? path.resolve(process.cwd(), 'public'),
};
