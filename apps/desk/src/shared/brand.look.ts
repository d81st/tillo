import { createSignal } from 'solid-js';
import type { rpc } from './rpc';

/** Лицо бизнеса — как его отдаёт сервер (core/brand) */
export type BrandView = Awaited<ReturnType<typeof rpc.brand.page>>;

/**
 * Лицо бизнеса на этом устройстве (учебник, глава 59). Программа запоминает его, чтобы при следующем открытии цвет был верным
 * с первого кадра, а после выхода человек возвращался на страницу входа своего бизнеса, а не на общую.
 */
const KEY = 'tillo.brand';

function read(): BrandView | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as BrandView | null;
    return v && typeof v.slug === 'string' && /^[a-z0-9-]{3,30}$/.test(v.slug) && typeof v.color === 'string' ? v : null;
  } catch {
    return null;
  }
}

const [brand, setBrand] = createSignal<BrandView | null>(read());
export { brand };

const paint = (color: string | undefined) => {
  if (color) document.documentElement.dataset.brand = color;
  else delete document.documentElement.dataset.brand;
};

/** Вид сменился: вошли в другой бизнес, поменяли цвет, услугу отключили (null — обычный вид) */
export function applyBrand(b: BrandView | null) {
  setBrand(b);
  paint(b?.color);
  try {
    if (b) localStorage.setItem(KEY, JSON.stringify(b));
    else localStorage.removeItem(KEY);
  } catch {
    /* без хранилища вид придёт с сервера */
  }
}

/** До первой отрисовки, как и тема */
export const startBrand = () => paint(brand()?.color);

/** Куда вести того, кто не вошёл */
export const loginPath = () => (brand() ? `/b/${brand()!.slug}` : '/login');
