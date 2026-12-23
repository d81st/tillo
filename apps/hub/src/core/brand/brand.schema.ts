import { z } from 'zod';
import { BRAND_BACKDROPS, BRAND_COLORS } from './brand.types.js';

/** Чужие имена и служебные адреса: страница «/b/payme» с нашей формой входа — готовая ловушка для паролей */
const RESERVED = new Set([
  'admin', 'administrator', 'api', 'app', 'b', 'billing', 'help', 'login', 'pay', 'payment', 'platform', 'root', 'security', 'settings', 'signup', 'site', 'support', 'system', 'test', 'www',
  'click', 'payme', 'uzum', 'uzcard', 'humo', 'paynet', 'apelsin', 'bank', 'soliq', 'mygov', 'telegram', 'google', 'apple',
]);
export const isReserved = (slug: string) => RESERVED.has(slug) || /tillo/.test(slug.replace(/-/g, '')) || /(^|-)(bank|payme|click|uzcard|humo)(-|$)/.test(slug);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/, 'Адрес — от 3 до 30 знаков: латинские буквы, цифры и дефис');

/** Одна строка обычного текста: без управляющих и невидимых знаков, которыми подделывают надписи */
const line = (max: number, what: string) =>
  z
    .string()
    .transform((s) => s.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(max, `${what} — до ${max} символов`));

export const saveBrandSchema = z.object({
  slug: slugSchema.refine((s) => !isReserved(s), 'Этот адрес занят — выберите другой'),
  color: z.enum(BRAND_COLORS),
  title: line(60, 'Заголовок'),
  greeting: line(200, 'Приветствие'),
  backdrop: z.enum(BRAND_BACKDROPS),
});
export type SaveBrandInput = z.infer<typeof saveBrandSchema>;

export const pictureKind = z.enum(['logo', 'photo']);
export type PictureKind = z.infer<typeof pictureKind>;
export const pageSchema = z.object({ slug: slugSchema });
