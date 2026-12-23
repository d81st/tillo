import type { Db } from '../lib/db.js';
import type { AuthUser } from '../../middleware/auth.js';

/**
 * «Держатель чека» (ядро + модули, шаг 4): дело отрасли, в чек которого кладут товары, а оплачивают потом вместе
 * с ним — стол клуба (сессия), визит салона. Продажа хранит его в sales.ref_type + ref_id. Касса бара не знает
 * отраслей: спрашивает держателя, можно ли сейчас добавить товар, и называет его в сообщениях. Подключение — src/modules.ts.
 */
export interface SaleHolder {
  /** ref_type продажи: session, visit … */
  type: string;
  module: string;
  /** Поле старого экрана в POST /api/sales (sessionId, visitId) — пока экран не перешёл на ref (шаг 6) */
  legacyField?: string;
  /** Можно ли сейчас добавить товар в этот чек (активная сессия, открытый визит); права проверяет здесь же */
  attach(db: Db, id: number, user: AuthUser): Promise<void>;
  /** «с сессией», «с визитом» — в сообщениях «удалить или вернуть нельзя» */
  together: string;
  /** SQL по s.ref_id: короткое имя чека в списке продаж (стол «PS 1») */
  labelSql?: string;
}

const holders: SaleHolder[] = [];

export function registerSaleHolder(h: SaleHolder): void {
  if (holders.some((x) => x.type === h.type)) return;
  holders.push(h);
}

export function saleHolder(type: string | null | undefined): SaleHolder | undefined {
  return type ? holders.find((h) => h.type === type) : undefined;
}

export function saleHolders(): readonly SaleHolder[] {
  return holders;
}

/** SQL: имя чека отрасли для продажи s (NULL — продажа на кассе) */
export function saleLabelSql(): string {
  const withLabel = holders.filter((h) => h.labelSql);
  if (!withLabel.length) return 'NULL::text';
  return `CASE s.ref_type ${withLabel.map((h) => `WHEN '${h.type}' THEN ${h.labelSql}`).join(' ')} END`;
}

/**
 * «Откуда чек»: дело отрасли, которое само пробило продажу (заказ магазина и кафе, выезд из номера). Чек удаляют — дело обязано
 * узнать: иначе заказ навсегда «оплачен», хотя денег и чека нет.
 */
export interface SaleExtra {
  /** Как это назвать кассиру и в чеке возврата */
  title: string;
  amount: number;
}
export interface SaleOrigin {
  /** Чек этого дела удалять нельзя — почему (null — можно) */
  blocker?(db: Db, saleId: number): Promise<string | null>;
  /** Сверх товаров в чеке — процент за обслуживание. Вернули блюдо — возвращается и его доля; null — в этом чеке такого нет */
  extra?(db: Db, saleId: number): Promise<SaleExtra | null>;
  /** Чек — заказ кухни: то, чему не ведут остаток, приготовили для этого гостя, на полку оно не вернётся */
  cooked?(db: Db, saleId: number): Promise<boolean>;
  /** Чек удалён (в той же транзакции) */
  deleted?(db: Db, saleId: number, reason: string): Promise<void>;
}
const origins: SaleOrigin[] = [];
export function registerSaleOrigin(o: SaleOrigin): void {
  if (!origins.includes(o)) origins.push(o);
}
export const saleOrigins = (): readonly SaleOrigin[] => origins;

export async function saleExtra(db: Db, saleId: number): Promise<SaleExtra | null> {
  for (const o of origins) {
    const e = await o.extra?.(db, saleId);
    if (e && e.amount > 0) return e;
  }
  return null;
}

export async function saleCooked(db: Pick<Db, 'query'>, saleId: number): Promise<boolean> {
  for (const o of origins) if (await o.cooked?.(db as Db, saleId)) return true;
  return false;
}

/**
 * «Чужая касса» (ядро + модули, шаг 7): продажи, которые пришли из кассы модуля (касса ПК-зала) — их деньги и смена
 * в той кассе. В продаже — sales.kept_by = ключ модуля; на сайте такой чек не удаляют и не возвращают, а говорят где.
 */
export interface SaleKeeper {
  /** sales.kept_by */
  module: string;
  /** Почему нельзя удалить здесь */
  deleteError: string;
  /** Почему нельзя оформить возврат здесь */
  returnError: string;
}

const keepers: SaleKeeper[] = [];

export function registerSaleKeeper(k: SaleKeeper): void {
  if (!keepers.some((x) => x.module === k.module)) keepers.push(k);
}

export function saleKeeper(module: string | null | undefined): SaleKeeper | undefined {
  return module ? keepers.find((k) => k.module === module) ?? { module, deleteError: 'Продажа из кассы другого модуля — здесь она не удаляется', returnError: 'Чек другой кассы — возврат оформляется там' } : undefined;
}
