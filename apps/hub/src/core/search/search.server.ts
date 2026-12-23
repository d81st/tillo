import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { isoDates } from '../lib/iso.js';
import { search } from './search.service.js';

/** Быстрый поиск из шапки (rpc.search.find). Только чтение, только свой клуб (RLS) */
export const searchFns = {
  /** Поиск по всему бизнесу */
  find: fn
    .route({ method: 'GET' })
    // Длинный ввод сервис обрезает сам (как прежний адрес); предел — только от мусора
    .input(z.object({ q: z.string().max(2000).default('') }))
    .handler(async ({ input, context }) => isoDates(await search(input.q, context.user))),
};
