import { createHash } from 'node:crypto';
import { asSystem, pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { extrasOf } from '../lib/extras.js';
import { detectMime } from '../files/files.detect.js';
import type { PictureKind, SaveBrandInput } from './brand.schema.js';
import { slugFrom } from './brand.slug.js';
import { BRAND_ACCENT, BRAND_BACKDROPS, BRAND_COLORS, type BrandKit, type BrandBackdrop, type BrandColor, type BrandSettings, type BrandView } from './brand.types.js';

/**
 * Лицо бизнеса: одно на все отрасли. Оформление берут страница входа (/b/<имя>), сама программа и страницы для клиентов.
 * Наружу оно видно, только пока подключена услуга «Фирменный стиль» и бизнес не заблокирован.
 */

export const PICTURE_MAX: Record<PictureKind, number> = { logo: 400_000, photo: 1_000_000 };

interface Row {
  business_id: number;
  business: string;
  slug: string;
  color: string;
  title: string;
  greeting: string;
  backdrop: string;
  logo_hash: string | null;
  photo_hash: string | null;
}
const SELECT = `SELECT br.business_id, b.name AS business, br.slug, br.color, br.title, br.greeting, br.backdrop, br.logo_hash, br.photo_hash
                FROM business_brand br JOIN businesses b ON b.id = br.business_id`;
/** Условие «видно без входа» */
const PUBLIC = `b.status = 'active' AND EXISTS (SELECT 1 FROM business_extras e WHERE e.business_id = br.business_id AND e.extra = 'brand')`;

/** Значения из более новой версии сервера страницу не ломают — обычный вид */
const oneOf = <T extends string>(list: readonly T[], v: string, usual: T): T => (list as readonly string[]).includes(v) ? (v as T) : usual;
const pictureUrl = (slug: string, kind: PictureKind, hash: string | null) => (hash ? `/api/brand/${slug}/${kind}?v=${hash}` : null);
const view = (r: Row): BrandView => ({
  slug: r.slug,
  business: r.business,
  color: oneOf<BrandColor>(BRAND_COLORS, r.color, 'blue'),
  title: r.title,
  greeting: r.greeting,
  backdrop: oneOf<BrandBackdrop>(BRAND_BACKDROPS, r.backdrop, 'glow'),
  logo: pictureUrl(r.slug, 'logo', r.logo_hash),
  photo: pictureUrl(r.slug, 'photo', r.photo_hash),
});

/** Страница бизнеса по адресу — без входа. Нет такой, не подключена или бизнес заблокирован — один и тот же ответ */
export async function brandPage(slug: string): Promise<BrandView> {
  const { rows } = await asSystem(() => query<Row>(`${SELECT} WHERE br.slug = $1 AND ${PUBLIC}`, [slug]));
  if (!rows[0]) throw new HttpError(404, 'Страница не найдена', 'NO_PAGE');
  return view(rows[0]);
}

/** Оформление бизнеса для программы и его страниц; услуга не подключена — null, вид обычный */
export async function brandOf(businessId: number): Promise<BrandView | null> {
  const { rows } = await asSystem(() => query<Row>(`${SELECT} WHERE br.business_id = $1 AND ${PUBLIC}`, [businessId]));
  return rows[0] ? view(rows[0]) : null;
}

/** Метка вида: сменилась — программе на компьютерах бизнеса пора забрать его заново. Обычный вид — пусто */
export async function brandMark(businessId: number): Promise<string> {
  const { rows } = await asSystem(() => query<Row>(`${SELECT} WHERE br.business_id = $1 AND ${PUBLIC}`, [businessId]));
  return rows[0] ? `${view(rows[0]).color}-${rows[0].logo_hash ?? ''}` : '';
}

/** Вид целиком. Windows без дополнений WebP не читает — такой логотип не отдаём, останется первая буква названия */
export async function brandKit(businessId: number): Promise<BrandKit | null> {
  const { rows } = await asSystem(() =>
    query<Row & { logo: Buffer | null; logo_mime: string | null }>(`${SELECT.replace('SELECT', 'SELECT br.logo, br.logo_mime,')} WHERE br.business_id = $1 AND ${PUBLIC}`, [businessId]),
  );
  const r = rows[0];
  if (!r) return null;
  const fits = r.logo && r.logo_hash && (r.logo_mime === 'image/png' || r.logo_mime === 'image/jpeg');
  return { accent: BRAND_ACCENT[view(r).color], logo: fits ? { hash: r.logo_hash!, data: r.logo!.toString('base64') } : null };
}

/**
 * Картинка по адресу. До подключения услуги её видит только тот, у кого точный адрес с отпечатком, — владелец в образце
 * оформления; просто по имени страницы она закрыта, как и сама страница.
 */
export async function brandPicture(slug: string, kind: PictureKind, hash: string): Promise<{ bytes: Buffer; mime: string; hash: string }> {
  const { rows } = await asSystem(() =>
    query<{ bytes: Buffer | null; mime: string; hash: string }>(
      `SELECT br.${kind} AS bytes, br.${kind}_mime AS mime, br.${kind}_hash AS hash FROM business_brand br JOIN businesses b ON b.id = br.business_id WHERE br.slug = $1 AND b.status = 'active' AND (br.${kind}_hash = $2 OR (${PUBLIC}))`,
      [slug, hash],
    ),
  );
  if (!rows[0]?.bytes) throw new HttpError(404, 'Картинка не найдена');
  return { bytes: rows[0].bytes, mime: rows[0].mime, hash: rows[0].hash };
}

/** Свободный адрес по названию: занят — с номером */
async function freeSlug(businessId: number, name: string): Promise<string> {
  const base = slugFrom(name) || `biznes-${businessId}`;
  const tries = [base, `${base.slice(0, 26)}-${businessId}`];
  const { rows } = await asSystem(() => query<{ slug: string }>('SELECT slug FROM business_brand WHERE slug = ANY($1)', [tries]));
  return tries.find((t) => !rows.some((r) => r.slug === t)) ?? `biznes-${businessId}`;
}

export async function brandSettings(user: AuthUser): Promise<BrandSettings> {
  const id = user.businessId!;
  const [{ rows }, extras] = await Promise.all([query<Row>(`${SELECT} WHERE br.business_id = app_business_id()`), extrasOf(id)]);
  const enabled = extras.includes('brand');
  if (rows[0]) return { enabled, saved: true, brand: view(rows[0]) };
  const name = (await query<{ name: string }>('SELECT name FROM businesses WHERE id = app_business_id()')).rows[0]?.name ?? '';
  return { enabled, saved: false, brand: { slug: await freeSlug(id, name), business: name, color: 'blue', title: '', greeting: '', backdrop: 'glow', logo: null, photo: null } };
}

/** Адрес занят другим бизнесом: под защитой строк его не видно, поэтому узнаём от самой базы */
const taken = (err: unknown) => (err as { code?: string }).code === '23505';

export async function saveBrand(d: SaveBrandInput, user: AuthUser): Promise<BrandSettings> {
  const old = await brandSettings(user);
  try {
    await query(
      `INSERT INTO business_brand (slug, color, title, greeting, backdrop) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (business_id) DO UPDATE SET slug = $1, color = $2, title = $3, greeting = $4, backdrop = $5, updated_at = now()`,
      [d.slug, d.color, d.title, d.greeting, d.backdrop],
    );
  } catch (err) {
    if (taken(err)) throw new HttpError(409, 'Этот адрес занят — выберите другой', 'DUPLICATE', 'slug');
    throw err;
  }
  const { slug, color, title, greeting, backdrop } = old.brand;
  await audit(pool, user.id, 'brand.update', 'business', user.businessId, old.saved ? { slug, color, title, greeting, backdrop } : null, d);
  return brandSettings(user);
}

/** Логотип или фото фона. Тип — по содержимому; SVG не принимаем: это документ со скриптами, а не картинка */
export async function setPicture(kind: PictureKind, bytes: Buffer, user: AuthUser): Promise<BrandSettings> {
  if (bytes.length > PICTURE_MAX[kind]) throw new HttpError(413, `Картинка больше ${PICTURE_MAX[kind] / 1000} КБ — уменьшите её`, 'FILE_TOO_BIG', 'file');
  const mime = detectMime(bytes);
  if (!mime?.startsWith('image/')) throw new HttpError(400, 'Нужна картинка: PNG, JPEG или WebP', 'FILE_TYPE', 'file');
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const cur = await brandSettings(user);
  // Картинку можно выбрать раньше, чем нажать «Сохранить»: строка появится с предложенным адресом
  await query(
    `INSERT INTO business_brand (slug, ${kind}, ${kind}_mime, ${kind}_hash) VALUES ($1, $2, $3, $4)
     ON CONFLICT (business_id) DO UPDATE SET ${kind} = $2, ${kind}_mime = $3, ${kind}_hash = $4, updated_at = now()`,
    [cur.brand.slug, bytes, mime, hash],
  );
  await audit(pool, user.id, 'brand.picture', 'business', user.businessId, null, { kind, size: bytes.length });
  return brandSettings(user);
}

export async function removePicture(kind: PictureKind, user: AuthUser): Promise<BrandSettings> {
  const r = await query(`UPDATE business_brand SET ${kind} = NULL, ${kind}_mime = NULL, ${kind}_hash = NULL, updated_at = now() WHERE business_id = app_business_id() AND ${kind} IS NOT NULL`);
  if (r.rowCount) await audit(pool, user.id, 'brand.picture', 'business', user.businessId, { kind }, null);
  return brandSettings(user);
}
