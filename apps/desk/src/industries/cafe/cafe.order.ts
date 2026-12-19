import type { CafeItemStatus } from './cafe.types';

/** Заказ кафе без разметки: статусы позиций и формулы счёта — те же, что на сервере; общее для зала, счёта и пречека */

export const ITEM_STATUS: Record<CafeItemStatus, { label: string; tone: 'info' | 'success' | 'warning' | 'danger' | 'accent' | undefined }> = {
  new: { label: 'не отправлено', tone: 'warning' },
  sent: { label: 'на кухне', tone: 'info' },
  cooking: { label: 'готовится', tone: 'accent' },
  ready: { label: 'готово', tone: 'success' },
  served: { label: 'подано', tone: undefined },
  cancelled: { label: 'отменено', tone: 'danger' },
};

/** Обслуживание: процент от суммы, до 100 сум */
export function serviceFor(base: number, pct: number): number {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

/** Скидка процентом: от суммы, вверх до 100 сум */
export function fromPercent(base: number, pct: number): number {
  if (pct <= 0) return 0;
  return Math.min(base, Math.ceil((base * pct) / 100 / 100) * 100);
}
