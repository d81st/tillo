import { z } from 'zod';
import { fn, openFn } from '../../http/rpc.js';
import { rateLimit } from '../../http/rate-limit.js';
import type { NativeRoutes } from '../../http/native.js';
import { pageSchema, pictureKind, saveBrandSchema, slugSchema } from './brand.schema.js';
import { brandOf, brandPage, brandPicture, brandSettings, PICTURE_MAX, removePicture, saveBrand, setPicture } from './brand.service.js';

const none = z.object({}).optional();
/** Без входа: страницу открывают, а не перебирают адреса подряд */
const pageLimiter = rateLimit({ windowMs: 60_000, limit: 60, message: { error: 'Слишком много запросов — подождите минуту', code: 'RATE_LIMIT' } });
const pictureLimiter = rateLimit({ windowMs: 60_000, limit: 240, message: { error: 'Слишком много запросов — подождите минуту', code: 'RATE_LIMIT' } });
const manage = fn.meta({ perms: ['settings.manage'], live: ['brand'] });

/** Лицо бизнеса (rpc.brand.*): страница без входа, вид программы для сотрудников и настройка */
export const brandFns = {
  page: openFn
    .meta({ rateLimit: pageLimiter })
    .route({ method: 'GET' })
    .input(pageSchema)
    .handler(({ input }) => brandPage(input.slug)),
  /** Вид программы: логотип и цвет своего бизнеса; обычный — null */
  mine: fn
    .route({ method: 'GET' })
    .input(none)
    .handler(async ({ context }) => ({ brand: context.user.businessId ? await brandOf(context.user.businessId) : null })),
  settings: manage.route({ method: 'GET' }).input(none).handler(({ context }) => brandSettings(context.user)),
  save: manage.input(saveBrandSchema).handler(({ input, context }) => saveBrand(input, context.user)),
  setPicture: manage
    .meta({ fileLimit: PICTURE_MAX.photo + 64 * 1024 })
    .input(z.object({ kind: pictureKind, file: z.file() }))
    .handler(async ({ input, context }) => setPicture(input.kind, Buffer.from(await input.file.arrayBuffer()), context.user)),
  removePicture: manage.input(z.object({ kind: pictureKind })).handler(({ input, context }) => removePicture(input.kind, context.user)),
};

/** Картинки — адресом: их показывает `<img>` на странице, где никто ещё не вошёл */
export const brandRoutes: NativeRoutes = (r) => {
  r.get('/:slug/:kind', { open: true, rateLimit: pictureLimiter }, async (req, reply) => {
    const p = z.object({ slug: slugSchema, kind: pictureKind }).safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'Not found' });
    const v = (req.query as { v?: unknown }).v;
    const pic = await brandPicture(p.data.slug, p.data.kind, typeof v === 'string' ? v : '');
    // Адрес с отпечатком содержимого не меняется никогда; без него или со старым — короткая память
    reply.header('Cache-Control', v === pic.hash ? 'public, max-age=31536000, immutable' : 'public, max-age=60');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    return reply.type(pic.mime).send(pic.bytes);
  });
};
