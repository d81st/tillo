import { existsSync } from 'node:fs';

// Настройки для разработки — файл .env рядом с сервером; на Render они приходят из окружения и сильнее файла
if (existsSync('.env')) process.loadEnvFile('.env');

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export const config = {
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
  /** Закрытый ключ подписи лицензий кассы ПК-зала (PEM или base64 от PEM); нет — лицензии не выдаются и касса работает без проверки */
  licenseSigningKey: process.env.LICENSE_SIGNING_KEY ?? '',
  /** Сколько компьютеров разрешает лицензия по умолчанию (пока нет подписки по модулям) */
  licensePcs: Number(process.env.LICENSE_PCS ?? 100),
  /** Накатывать миграции при старте сервера */
  autoMigrate: (process.env.AUTO_MIGRATE ?? 'true') === 'true',
  /** Администратор системы (регистрирует клубы): создаётся при старте, если его ещё нет */
  superadminUsername: (process.env.SUPERADMIN_USERNAME ?? '').trim(),
  superadminPassword: process.env.SUPERADMIN_PASSWORD ?? '',
  /** Telegram-бот для клиентов (долги, история, напоминания). Пусто — бот выключен */
  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN ?? '').trim(),
  /** Группа Telegram для сообщений о сбоях сервера (номер чата, у групп — с минусом). Пусто — не сообщаем */
  alertChatId: (process.env.ALERT_TELEGRAM_CHAT_ID ?? '').trim(),
  /** Внешний адрес сервера для вебхука Telegram; Render задаёт RENDER_EXTERNAL_URL сам */
  publicUrl: (process.env.PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? '').trim(),
  /**
   * Ключ шифрования ключей мерчанта и кассы (32 байта: base64 или 64 hex-символа). В базе его нет —
   * утечка базы не раскрывает ключи провайдеров. Пусто — ключи провайдеров сохранить нельзя (тестовый провайдер работает).
   */
  secretsKey: (process.env.SECRETS_KEY ?? '').trim(),
  /**
   * Хранилище файлов (фото и документы дел). supabase — приватный бакет Supabase Storage: нужны SUPABASE_URL и
   * SUPABASE_SERVICE_ROLE_KEY (вводятся на Render, в репозитории их нет). local — папка FILES_DIR, только для разработки и
   * проверок. Без настроек на проде загрузка выключена (off): диск Render стирается при каждой выкатке, а молча терять файлы нельзя.
   */
  filesDriver: ((): 'supabase' | 'local' | 'off' => {
    const set = (process.env.FILES_DRIVER ?? '').trim();
    if (set === 'local' || set === 'off' || set === 'supabase') return set;
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) return 'supabase';
    return (process.env.NODE_ENV ?? 'development') === 'production' ? 'off' : 'local';
  })(),
  filesDir: process.env.FILES_DIR ?? '',
  filesBucket: (process.env.FILES_BUCKET ?? 'tillo-files').trim(),
  supabaseUrl: (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
  supabaseServiceKey: (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim(),
};

if (config.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters');
}
