import type { IncomingMessage } from 'node:http';
import type { AuthUser } from './auth.js';
import { claimKey, KEY_RE, releaseKey, requestHash, saveResult, type KeyOwner } from '../core/idempotency/index.js';
import { HttpError } from './http-error.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const HEADER = 'idempotency-key';
const CLAIMED = Symbol('idempotency-claimed');

type Claimable = IncomingMessage & { [CLAIMED]?: true };

/**
 * Ключ повтора (как Idempotency-Key у Stripe). Экран прикладывает к изменяющему запросу случайный ключ;
 * если связь оборвалась и запрос пришёл ещё раз с тем же ключом, операция второй раз не проводится:
 * - уже прошла — отдаём сохранённый ответ (заголовок Idempotent-Replayed: true);
 * - ещё идёт — 409, экран подождёт и спросит тем же ключом ещё раз;
 * - сервер упал, не успев ответить, — по отметке в транзакции операции (core/lib/claim.ts): прошла — 409 «уже в списке», нет — проводим;
 * - с этим ключом приходил другой запрос — 422 (экран ошибся ключом, ничего не проводим).
 * Запоминается только успешный ответ (2xx): после отказа (нет смены, мало товара) тот же ключ проводит операцию заново.
 * Вызывается из http/native.ts уже в контексте бизнеса сотрудника; без ключа, для чтения и без бизнеса — запрос проводится как обычно.
 */
export interface RequestClaim {
  owner: KeyOwner;
  key: string;
  /** Операция с этим ключом уже прошла — её ответ */
  replay?: { status: number; body: unknown };
}

/**
 * Занять ключ повтора запроса. null — ключа нет (или чтение, или вход без бизнеса): запрос проводится как обычно.
 * Общая для маршрутов Express и родных маршрутов Fastify (http/native.ts).
 */
export async function claimRequest(req: IncomingMessage, user: AuthUser | undefined, method: string, url: string, body: unknown): Promise<RequestClaim | null> {
  const raw = req.headers[HEADER];
  const key = Array.isArray(raw) ? raw[0] : raw;
  const r = req as Claimable;
  if (!key || READ_METHODS.has(method) || !user || user.businessId === null || r[CLAIMED]) return null;
  if (!KEY_RE.test(key)) throw new HttpError(400, 'Неверный ключ повтора запроса', 'VALIDATION');
  r[CLAIMED] = true;

  const owner: KeyOwner = { businessId: user.businessId, userId: user.id };
  const claim = await claimKey(owner, key, requestHash(method, url, body));
  if (claim.kind === 'replay') return { owner, key, replay: { status: claim.status, body: claim.body } };
  if (claim.kind === 'busy') {
    throw new HttpError(409, 'Прошлое нажатие ещё выполняется. Подождите немного и нажмите ещё раз — дважды операция не пройдёт', 'IDEMPOTENCY_IN_PROGRESS');
  }
  if (claim.kind === 'applied') {
    throw new HttpError(409, 'Операция прошла, но ответ потерялся: сервер перезапускался. Она уже в списке — второй раз не проводите', 'IDEMPOTENCY_APPLIED');
  }
  if (claim.kind === 'mismatch') {
    throw new HttpError(422, 'Прошлое нажатие могло пройти: закройте окно, проверьте и повторите', 'IDEMPOTENCY_MISMATCH');
  }
  return { owner, key };
}

/** Операция упала — ключ свободен: тот же ключ проведёт её заново */
export async function releaseClaim(claim: RequestClaim): Promise<void> {
  await releaseKey(claim.owner, claim.key).catch((e) => console.error('[idempotency] release:', e instanceof Error ? e.message : e));
}

/** Успешный JSON-ответ запоминается для повтора; остальное (отказ, файл) — ключ освобождается */
export async function finishClaim(claim: RequestClaim, status: number, replayable: boolean, body: unknown): Promise<void> {
  const ok = status >= 200 && status < 300;
  try {
    if (ok && replayable) await saveResult(claim.owner, claim.key, status, body);
    else await releaseKey(claim.owner, claim.key);
  } catch (e) {
    // Ответ уже ушёл; не запомнили — повтор вернёт 409 «уже выполняется» до истечения ключа, но не проведёт второй раз
    console.error('[idempotency] save:', e instanceof Error ? e.message : e);
  }
}
