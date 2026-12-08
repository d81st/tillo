import type { Request, Response } from 'express';
import { claimKey, KEY_RE, releaseKey, requestHash, saveResult, type KeyOwner } from '../core/idempotency/index.js';
import { HttpError } from './http-error.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const HEADER = 'idempotency-key';
const CLAIMED = Symbol('idempotency-claimed');

type Claimable = Request & { [CLAIMED]?: true };

/**
 * Ключ повтора (как Idempotency-Key у Stripe). Экран прикладывает к изменяющему запросу случайный ключ;
 * если связь оборвалась и запрос пришёл ещё раз с тем же ключом, операция второй раз не проводится:
 * - уже прошла — отдаём сохранённый ответ (заголовок Idempotent-Replayed: true);
 * - ещё идёт — 409, экран подождёт и обновит данные;
 * - с этим ключом приходил другой запрос — 422 (экран ошибся ключом, ничего не проводим).
 * Запоминается только успешный ответ (2xx): после отказа (нет смены, мало товара) тот же ключ проводит операцию заново.
 * Вызывается из asyncHandler уже в контексте бизнеса сотрудника; без ключа, для чтения и без бизнеса — просто run().
 */
export async function idempotent(req: Request, res: Response, run: () => Promise<unknown>): Promise<unknown> {
  const user = req.user;
  const raw = req.headers[HEADER];
  const key = Array.isArray(raw) ? raw[0] : raw;
  const r = req as Claimable;
  if (!key || READ_METHODS.has(req.method) || !user || user.businessId === null || r[CLAIMED]) return run();
  if (!KEY_RE.test(key)) throw new HttpError(400, 'Неверный ключ повтора запроса', 'VALIDATION');
  r[CLAIMED] = true;

  const owner: KeyOwner = { businessId: user.businessId, userId: user.id };
  const claim = await claimKey(owner, key, requestHash(req.method, req.originalUrl, req.body));
  if (claim.kind === 'replay') {
    res.setHeader('Idempotent-Replayed', 'true');
    res.status(claim.status);
    if (claim.body === undefined) res.end();
    else res.json(claim.body);
    return;
  }
  if (claim.kind === 'busy') {
    throw new HttpError(409, 'Эта операция уже выполняется — подождите секунду и обновите экран', 'IDEMPOTENCY_IN_PROGRESS');
  }
  if (claim.kind === 'mismatch') {
    throw new HttpError(422, 'Прошлое нажатие могло пройти: закройте окно, проверьте и повторите', 'IDEMPOTENCY_MISMATCH');
  }

  // Тело ответа — чтобы отдать его повтору
  let captured: { body: unknown } | undefined;
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    captured = { body };
    return json(body);
  };

  try {
    await run();
  } catch (err) {
    await releaseKey(owner, key).catch((e) => console.error('[idempotency] release:', e instanceof Error ? e.message : e));
    throw err;
  }
  const ok = res.statusCode >= 200 && res.statusCode < 300;
  // Ответ без JSON (файл, CSV) повтором не отдать — такой ключ просто освобождаем
  const replayable = res.headersSent && (captured !== undefined || res.statusCode === 204);
  try {
    if (ok && replayable) await saveResult(owner, key, res.statusCode, captured?.body);
    else await releaseKey(owner, key);
  } catch (e) {
    // Ответ уже ушёл; не запомнили — повтор вернёт 409 «уже выполняется» до истечения ключа, но не проведёт второй раз
    console.error('[idempotency] save:', e instanceof Error ? e.message : e);
  }
}
