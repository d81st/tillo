import { z } from 'zod';
import { UNITS } from './products.model.js';

export const setProductOptionsSchema = z.object({
  options: z
    .array(
      z.object({
        kind: z.enum(['one', 'add']),
        group: z.string().trim().max(40).optional().default(''),
        name: z.string().trim().min(1, 'Укажите название варианта').max(60),
        priceDelta: z.number().int().min(-10_000_000).max(10_000_000).optional().default(0),
      }),
    )
    .max(40, 'Не больше 40 вариантов у блюда'),
});

export const productSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60, 'Название — до 60 символов'),
  price: z.number().int().min(0, 'Цена не может быть отрицательной'),
  category: z.string().trim().max(40).optional().default(''),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
  costPrice: z.number().int().min(0, 'Себестоимость не может быть отрицательной').optional().default(0),
  lowStockThreshold: z.number().int().min(0).optional().default(0),
  unit: z.enum(UNITS).optional().default('pcs'),
  trackStock: z.boolean().optional().default(true),
  barcode: z.string().trim().max(40).optional().default(''),
  /** Код ИКПУ для будущего фискального чека. Пусто — ещё не заполнен. */
  ikpu: z.string().trim().regex(/^$|^\d{1,17}$/, 'ИКПУ — до 17 цифр').optional().default(''),
  isPinned: z.boolean().optional().default(false),
  // На вес: цена и себестоимость за кг, остатки (начальный, порог) — в граммах
  byWeight: z.boolean().optional().default(false),
  // false — сырьё для техкарт: принимают и списывают, но не продают отдельно
  forSale: z.boolean().optional().default(true),
  // Начальный остаток — только при создании; дальше через приход/списание/инвентаризацию
  stockQty: z.number().int().min(0).optional(),
  // Общий каталог группы: своя цена в этом бизнесе (цена группы на него не действует)
  ownPrice: z.boolean().optional().default(false),
});
