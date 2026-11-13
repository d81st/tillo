import 'dotenv/config';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd: (process.env.NODE_ENV ?? 'development') === 'production',
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL'),
  databaseSsl: (process.env.DATABASE_SSL ?? 'false') === 'true',
  jwtSecret: required('JWT_SECRET'),
  /** Короткий access-токен; продлевается refresh-токеном из httpOnly-cookie */
  accessTtl: process.env.JWT_EXPIRES_IN && process.env.JWT_EXPIRES_IN !== '12h' ? process.env.JWT_EXPIRES_IN : '15m',
  refreshTtlDays: Number(process.env.REFRESH_TTL_DAYS ?? 30),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  /** Прежнее имя переменной CLUB_TIMEZONE ещё может стоять в окружении Render */
  businessTimezone: process.env.BUSINESS_TIMEZONE ?? process.env.CLUB_TIMEZONE ?? 'Asia/Tashkent',
  /** Накатывать миграции при старте сервера (удобно для бесплатного Render без preDeploy) */
  autoMigrate: (process.env.AUTO_MIGRATE ?? 'true') === 'true',
  /** Администратор системы (регистрирует клубы): создаётся при старте, если его ещё нет */
  superadminUsername: (process.env.SUPERADMIN_USERNAME ?? '').trim(),
  superadminPassword: process.env.SUPERADMIN_PASSWORD ?? '',
  /** Telegram-бот для клиентов (долги, история, напоминания). Пусто — бот выключен */
  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN ?? '').trim(),
  /** Внешний адрес сервера для вебхука Telegram; Render задаёт RENDER_EXTERNAL_URL сам */
  publicUrl: (process.env.PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? '').trim(),
  /**
   * Ключ шифрования ключей мерчанта и кассы (32 байта: base64 или 64 hex-символа). В базе его нет —
   * утечка базы не раскрывает ключи провайдеров. Пусто — ключи провайдеров сохранить нельзя (тестовый провайдер работает).
   */
  secretsKey: (process.env.SECRETS_KEY ?? '').trim(),
};

if (config.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters');
}
