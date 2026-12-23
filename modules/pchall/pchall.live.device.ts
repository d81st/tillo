import { HttpError, type SocketAccept, subscribeLive } from '@hub/kit';
import { z } from 'zod';
import { siteNews, withApp } from './pchall.app.service.js';

/*
 * Постоянное подключение кассы — `/api/club-app/live` (учебник, глава 42). Одно на весь обмен вместо отдельного
 * HTTPS-запроса раз в несколько секунд:
 * - касса → сайт: { id, method, path, body } — тот же адрес /api/club-app, что и обычным запросом; ответ — { id, status, data };
 * - сайт → касса: { t: 'news', … } — метки из siteNews сразу, как они изменились (оплатили счёт, поменяли прайс или
 *   товар, отключили сотрудника). Сами данные касса забирает обычным адресом.
 * Подключения нет или оборвалось — касса работает обычными запросами, поэтому старые кассы и сайт друг другу не мешают.
 */

/** Только адреса обмена: без подключения по коду (ключа ещё нет) и без «..» и чужих разделов в пути */
const frameSchema = z.object({
  id: z.number().int().nonnegative(),
  method: z.enum(['GET', 'POST', 'PUT']),
  path: z.string().max(300).regex(/^\/(?!pair\b|live\b)[a-z-]+(\/[a-z]+|\/\d+(\/[a-z]+)?)?(\?[\w=%.~&!'()*-]*)?$/),
  body: z.unknown().optional(),
});

/** Темы, после которых метки кассы могли измениться. Свои загрузки кассы (pc-hall) сюда не входят */
const TOPICS = new Set(['online-payments', 'pc-prices', 'pc-credit', 'pc-apps', 'settings', 'integrations', 'products', 'sales', 'users', 'brand']);
/** Этого касса ждёт прямо сейчас: гость стоит с телефоном, кассу отключают. Остальное собираем в одно сообщение */
const URGENT = new Set(['online-payments', 'pc-apps', 'settings']);
const CALM_MS = 3_000;
/** Ключ и модуль перепроверяются и без событий */
const RECHECK_MS = 10 * 60_000;
/** Касса шлёт запросы по одному (и вход сотрудника между ними) — больше сразу ей не нужно */
const MAX_BUSY = 16;
/** Коды закрытия: ключ больше не действует; модуль выключен */
const CLOSE = { APP_REVOKED: 4401, MODULE_OFF: 4403 } as Record<string, number>;

export const clubAppSocket: SocketAccept = async (req, call) => {
  const key = String(req.headers['x-app-key'] ?? '');
  const app = await withApp(key, async (a) => a);

  return (ws) => {
    let sent = '';
    let busy = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let due = 0;
    const seen = new Set<string>();
    const send = (data: unknown) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));
    };

    /** Сверить метки и сказать кассе, если что-то поменялось; заодно — действует ли ещё ключ */
    const news = async () => {
      timer = null;
      const topics = new Set(seen);
      seen.clear();
      try {
        const now = await withApp(key, siteNews);
        const text = JSON.stringify(now);
        // Оплатили второй счёт, пока касса зачисляла первый, — число то же, а сказать надо
        const paid = topics.has('online-payments') && now.onlineTopupsPaid > 0;
        const credit = topics.has('pc-credit');
        if (text === sent && !paid && !credit) return;
        sent = text;
        send({ t: 'news', ...now, ...(credit ? { credit } : {}) });
      } catch (err) {
        const code = err instanceof HttpError ? CLOSE[err.code ?? ''] : undefined;
        if (code) ws.close(code, (err as HttpError).code);
        // База моргнула: метки уйдут с ответом на следующую отметку «на связи»
        else console.error('[касса] новости не отправлены:', err instanceof Error ? err.message : err);
      }
    };
    const plan = (ms: number) => {
      const at = Date.now() + ms;
      if (timer && due <= at) return;
      if (timer) clearTimeout(timer);
      due = at;
      timer = setTimeout(() => void news(), ms);
    };

    const sub = subscribeLive(app.businessId, undefined, (ev) => {
      const mine = ev.topics.filter((t) => TOPICS.has(t));
      if (!mine.length) return;
      for (const t of mine) seen.add(t);
      plan(mine.some((t) => URGENT.has(t)) ? 0 : CALM_MS);
    });
    const recheck = setInterval(() => plan(0), RECHECK_MS);
    ws.on('close', () => {
      sub.unsubscribe();
      clearInterval(recheck);
      if (timer) clearTimeout(timer);
    });

    ws.on('message', (raw, binary) => {
      let json: unknown = null;
      try {
        if (!binary) json = JSON.parse((raw as Buffer).toString('utf8'));
      } catch {
        /* не JSON — ниже закроем подключение */
      }
      const f = frameSchema.safeParse(json);
      if (!f.success) {
        const id = (json as { id?: unknown } | null)?.id;
        // Кадр с номером, но не тот адрес — отказ на этот запрос; не наш формат совсем — разговаривать не о чем
        if (typeof id === 'number') send({ id, status: 404, data: { error: 'Не найдено', code: 'NOT_FOUND' } });
        else ws.close(1008, 'BAD_FRAME');
        return;
      }
      const { id, method, path, body } = f.data;
      if (busy >= MAX_BUSY) return send({ id, status: 429, data: { error: 'Слишком много запросов сразу', code: 'RATE_LIMIT' } });
      busy++;
      call(method, `/api/club-app${path}`, { 'x-app-key': key }, method === 'GET' ? undefined : (body ?? {}))
        .then(
          (res) => send({ id, ...res }),
          () => send({ id, status: 500, data: { error: 'Внутренняя ошибка сервера' } }),
        )
        .finally(() => busy--);
    });

    // Пока подключения не было, что-то могло измениться
    plan(0);
  };
};
