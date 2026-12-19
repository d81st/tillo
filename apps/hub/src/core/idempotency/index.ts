/**
 * Ключ повтора (как Idempotency-Key у Stripe): изменяющий запрос с тем же ключом второй раз не проводится —
 * сервер отдаёт сохранённый ответ. Подключён к каждому маршруту через asyncHandler (middleware/idempotency.ts).
 */
export { claimKey, releaseKey, requestHash, saveResult, KEY_RE } from './idempotency.service.js';
export type { Claim, KeyOwner } from './idempotency.types.js';
