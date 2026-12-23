import { isReserved } from './brand.schema.js';

const LETTERS: Record<string, string> = Object.fromEntries(
  [...'абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳ'].map((c, i) => [c, 'a b v g d e yo j z i y k l m n o p r s t u f x ts ch sh sh _ i _ e yu ya o q g h'.split(' ')[i].replace('_', '')]),
);
/** «Клуб Ёлка №1» → klub-yolka-1 */
export function slugFrom(name: string): string {
  const s = [...name.toLowerCase()].map((c) => LETTERS[c] ?? c).join('');
  const slug = s.replace(/[‘’ʻʼ'`]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
  return slug.length >= 3 && !isReserved(slug) ? slug : '';
}
