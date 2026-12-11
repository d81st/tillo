import type { NativeRouter } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { setItemStatusSchema } from './cafe.kitchen.schema.js';
import { setItemStatus, kitchenQueue } from './cafe.kitchen.service.js';

export function kitchenRoutes(r: NativeRouter) {
  // Статус позиции: повар — «готовлю» и «готово»; официант — «подано» (напитки — сразу, без кухни)
  r.post('/items/:itemId(^\\d+$)/status', { perms: ['kitchen.view', 'orders.manage'] }, async (req) => {
    const itemId = parseId((req.params as { itemId: string }).itemId);
    const { status } = parseBody(setItemStatusSchema, req.body);
    return setItemStatus(itemId, status, req.user!);
  });
  // Экран кухни: что готовить (по порядку отправки) и что готово, но ещё не забрали. Владелец и отчёты — только просмотр
  r.get('/kitchen', { perms: ['kitchen.view', 'orders.manage', 'reports.view'] }, async () => kitchenQueue());
}
