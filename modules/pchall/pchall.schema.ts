import { z } from 'zod';

export const appNameSchema = z.object({ name: z.string().trim().min(1, 'Укажите название').max(40, 'Название — до 40 символов') });

/** Приложение вводит код из CRM */
export const pairSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  version: z.string().trim().max(40).optional().default(''),
  machine: z.string().trim().max(100).optional().default(''),
});

const extId = z.string().trim().min(1).max(64);

/** Список компьютеров зала: приложение присылает его целиком — кого нет в списке, тот снят */
export const pcsSchema = z.object({
  pcs: z
    .array(
      z.object({
        extId,
        name: z.string().trim().min(1).max(40),
        zone: z.string().trim().max(30).optional().default(''),
        specs: z.string().trim().max(120).optional().default(''),
      }),
    )
    .max(300, 'За раз — до 300 компьютеров'),
});

const PC_STATUSES = ['free', 'busy', 'offline', 'service'] as const;

export const heartbeatSchema = z.object({
  version: z.string().trim().max(40).optional(),
  pcs: z.array(z.object({ extId, status: z.enum(PC_STATUSES) })).max(300).optional().default([]),
  /**
   * Балансы гостей на эту минуту — только изменившиеся. События (пополнение, конец сессии) сообщают баланс
   * после себя, но пока гость играет на деньги с баланса, событий нет: без этого облако показывало бы
   * баланс, которого у гостя уже нет.
   */
  guests: z.array(z.object({ extId, balance: z.number().int().min(0).max(1_000_000_000_000) })).max(500).optional().default([]),
  /** Цены, которые сейчас в кассе — когда изменились: на сайте их можно взять как основу */
  prices: z.object({ tariffs: z.array(z.unknown()).max(30), packages: z.array(z.unknown()).max(50) }).optional(),
});

/**
 * Завершённая сессия из приложения. Проверка сумм — по каждой сессии отдельно:
 * одна кривая запись не должна навсегда застрять в очереди приложения вместе с хорошими.
 */
export const pcSessionSchema = z.object({
  extId,
  pcExtId: z.string().trim().max(64).optional(),
  pcName: z.string().trim().max(40).optional().default(''),
  startedAt: z.string().datetime({ offset: true }),
  endedAt: z.string().datetime({ offset: true }),
  minutes: z.number().int().min(0).max(7 * 24 * 60),
  amount: z.number().int().min(0).max(100_000_000),
  discount: z.number().int().min(0).max(100_000_000).optional().default(0),
  cash: z.number().int().min(0).optional().default(0),
  card: z.number().int().min(0).optional().default(0),
  other: z.number().int().min(0).optional().default(0),
  /** Часть сессии, оплаченная с баланса гостя: эти деньги касса уже приняла при пополнении */
  balance: z.number().int().min(0).optional().default(0),
  /** Гость приложения, с чьего баланса списано, и его баланс после сессии */
  guestExtId: extId.optional(),
  balanceAfter: z.number().int().min(0).max(1_000_000_000_000).optional(),
  customerPhone: z.string().trim().max(30).optional(),
  customerName: z.string().trim().max(80).optional().default(''),
  operator: z.string().trim().max(60).optional().default(''),
  tariff: z.string().trim().max(60).optional().default(''),
  note: z.string().trim().max(200).optional().default(''),
});
export type PcSessionInput = z.infer<typeof pcSessionSchema>;

/**
 * Пополнение баланса гостя (или возврат остатка) на кассе приложения. Как и сессии, проверяется по одному:
 * кривая запись не должна задерживать остальные.
 */
export const pcTopupSchema = z.object({
  extId,
  kind: z.enum(['topup', 'refund']).optional().default('topup'),
  guestExtId: extId,
  guestName: z.string().trim().max(80).optional().default(''),
  guestPhone: z.string().trim().max(30).optional(),
  /** Деньги: принято от гостя (topup) или выдано ему (refund) */
  amount: z.number().int().min(1).max(100_000_000),
  /** Начислено сверху бесплатно — только при пополнении */
  bonus: z.number().int().min(0).max(100_000_000).optional().default(0),
  cash: z.number().int().min(0).optional().default(0),
  card: z.number().int().min(0).optional().default(0),
  other: z.number().int().min(0).optional().default(0),
  at: z.string().datetime({ offset: true }),
  /** Баланс гостя после операции — облако показывает его владельцу */
  balanceAfter: z.number().int().min(0).max(1_000_000_000_000).optional(),
  operator: z.string().trim().max(60).optional().default(''),
  note: z.string().trim().max(200).optional().default(''),
});
export type PcTopupInput = z.infer<typeof pcTopupSchema>;

const money = z.number().int().min(-1_000_000_000).max(1_000_000_000);

/** Сданная смена кассы приложения — справка для владельца */
export const pcShiftSchema = z.object({
  extId,
  openedAt: z.string().datetime({ offset: true }),
  closedAt: z.string().datetime({ offset: true }),
  openedBy: z.string().trim().max(60).optional().default(''),
  closedBy: z.string().trim().max(60).optional().default(''),
  cashStart: money,
  /** Забрали из кассы посреди смены (инкассация); кассы до 22.12 поле не присылают */
  collected: money.optional().default(0),
  cashExpected: money,
  cashCounted: money,
  discrepancy: money,
  cashNet: money,
  cardNet: money,
  otherNet: money.optional().default(0),
  refunds: money.optional().default(0),
  sessions: z.number().int().min(0).max(100_000),
  topups: money.optional().default(0),
  payouts: money.optional().default(0),
  fromBalance: money.optional().default(0),
  bonuses: money.optional().default(0),
  note: z.string().trim().max(300).optional().default(''),
});
export type PcShiftInput = z.infer<typeof pcShiftSchema>;
export const shiftsBatchSchema = z.object({ shifts: z.array(z.unknown()).min(1).max(100, 'За раз — до 100 смен') });

/** Касса просит ссылку на оплату: гость пополняет баланс сам, через приложение банка */
export const onlineTopupSchema = z.object({
  guestExtId: extId,
  guestName: z.string().trim().max(80).optional().default(''),
  amount: z.number().int().min(1000, 'Онлайн — от 1 000 сум').max(10_000_000, 'Онлайн — до 10 000 000 сум'),
});

/** Продажа бара в кассе приложения: строки по ценам кассы и оплата (баланс гостя — отдельно от денег) */
export const pcBarSaleSchema = z.object({
  extId,
  at: z.string().datetime({ offset: true }),
  operator: z.string().trim().max(60).optional().default(''),
  pcName: z.string().trim().max(40).optional().default(''),
  guestExtId: extId.optional(),
  guestName: z.string().trim().max(80).optional().default(''),
  items: z
    .array(z.object({ productId: z.number().int().positive(), name: z.string().trim().max(80).default(''), price: z.number().int().min(0).max(100_000_000), qty: z.number().int().min(1).max(99) }))
    .min(1)
    .max(50),
  total: z.number().int().min(0).max(1_000_000_000),
  cash: z.number().int().min(0).optional().default(0),
  card: z.number().int().min(0).optional().default(0),
  other: z.number().int().min(0).optional().default(0),
  balance: z.number().int().min(0).optional().default(0),
});
export type PcBarSaleInput = z.infer<typeof pcBarSaleSchema>;

export const barSalesBatchSchema = z.object({ sales: z.array(z.unknown()).min(1).max(200, 'За раз — до 200 продаж') });

/** Вход в кассу зала логином Tillo */
export const staffLoginSchema = z.object({ login: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) });

export const topupsBatchSchema = z.object({ topups: z.array(z.unknown()).min(1).max(200, 'За раз — до 200 пополнений') });

/** Пачка сессий: сам массив проверяется мягко, каждая сессия — отдельно */
export const sessionsBatchSchema = z.object({ sessions: z.array(z.unknown()).min(1).max(200, 'За раз — до 200 сессий') });

export const sessionsListSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

/* ---------- Цены ПК-зала: задаёт владелец на сайте, касса забирает ---------- */

const minuteOfDay = z.number().int().min(0).max(1440);
const price = z.number().int().min(0).max(100_000_000);

/** Дни недели промежутка: 0 — воскресенье … 6 — суббота; нет или пусто — каждый день */
const bandDays = z.array(z.number().int().min(0).max(6)).max(7).optional();

const priceBandSchema = z.object({ from: minuteOfDay, to: minuteOfDay, hourlyRate: price, days: bandDays }).refine((b) => b.from !== b.to, { message: 'Начало и конец промежутка совпадают', path: ['to'] });

const priceTariffSchema = z.object({
  /** '' — общий тариф: для зон, у которых своего нет */
  zone: z.string().trim().max(30),
  hourlyRate: price,
  bands: z.array(priceBandSchema).max(8).default([]),
});

const pricePackageSchema = z
  .object({
    /** Постоянный номер пакета: по нему касса узнаёт свой пакет. Нет — новый пакет */
    key: z.string().regex(/^[a-z0-9-]{8,40}$/).optional(),
    name: z.string().trim().min(1, 'Название пакета').max(60),
    zone: z.string().trim().max(30).default(''),
    minutes: z.number().int().min(1).max(4320).nullable().default(null),
    untilMinute: minuteOfDay.nullable().default(null),
    price,
    saleFrom: minuteOfDay.nullable().default(null),
    saleTo: minuteOfDay.nullable().default(null),
  })
  .refine((p) => (p.minutes === null) !== (p.untilMinute === null), { message: 'У пакета — либо длительность, либо «играть до»', path: ['minutes'] });

export const pricesSchema = z
  .object({
    tariffs: z.array(priceTariffSchema).min(1, 'Нужен хотя бы общий тариф').max(30),
    packages: z.array(pricePackageSchema).max(50).default([]),
  })
  .refine((p) => p.tariffs.some((t) => t.zone === ''), { message: 'Нужен общий тариф (для всех зон)', path: ['tariffs'] })
  .refine((p) => new Set(p.tariffs.map((t) => t.zone.toLowerCase())).size === p.tariffs.length, { message: 'Зона указана дважды', path: ['tariffs'] });
export type PricesInput = z.infer<typeof pricesSchema>;

/** Лимиты долга по уровням доверия клиента: название уровня и сумма (0 — долг не даём) */
export const creditLimitsSchema = z.object({
  limits: z
    .array(z.object({ level: z.string().trim().min(1).max(40), limit: z.number().int().min(0).max(100_000_000) }))
    .max(12)
    .refine((l) => new Set(l.map((x) => x.level.toLowerCase())).size === l.length, { message: 'Уровень указан дважды' }),
});
export type CreditLimitsInput = z.infer<typeof creditLimitsSchema>;
