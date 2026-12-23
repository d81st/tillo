import { asSystem, query } from '../../db/pool.js';

/**
 * Услуги за доплату — то, что бизнес получает сверх ядра и модулей (решение владельца 23.12: ядро и общий вид одинаковы для всех,
 * своё лицо — за доплату). Подключает их администратор системы, цена — рядом с ценами модулей (billing_module_prices, `extra.<ключ>`).
 * Новая услуга — строка здесь: в списке цен, расчёте и окне «Услуги» она появится сама.
 */
export const EXTRAS = [{ key: 'brand', label: 'Фирменный стиль', about: 'Своя страница входа, логотип и цвет — в программе и на страницах для клиентов' }] as const;

export type ExtraKey = (typeof EXTRAS)[number]['key'];
export const EXTRA_KEYS = EXTRAS.map((e) => e.key) as [ExtraKey, ...ExtraKey[]];
export const extraLabel = (key: ExtraKey) => EXTRAS.find((e) => e.key === key)!.label;
/** Ключ услуги в таблице цен */
export const priceKey = (key: ExtraKey) => `extra.${key}`;

/** Подключённые услуги бизнеса; незнакомые (из более новой версии) не показываем */
export async function extrasOf(businessId: number): Promise<ExtraKey[]> {
  const { rows } = await asSystem(() => query<{ extra: string }>('SELECT extra FROM business_extras WHERE business_id = $1', [businessId]));
  return EXTRA_KEYS.filter((k) => rows.some((r) => r.extra === k));
}
