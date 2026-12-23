import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BRAND_ACCENT, BRAND_COLORS } from './brand.types.js';
import { isReserved, saveBrandSchema } from './brand.schema.js';
import { slugFrom } from './brand.slug.js';

const css = readFileSync(join(fileURLToPath(import.meta.url), '../../../../../desk/src/shared/brand.css'), 'utf8');
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** Клиент выбирает любой цвет палитры — и любой обязан читаться: на кнопке, ссылкой на карточке, в меню гостя */
test('палитра бизнеса: у каждого цвета есть оттенки для обеих тем, и текст на них читается', () => {
  for (const color of BRAND_COLORS) {
    const m = css.match(new RegExp(`\\[data-brand='${color}'\\] \\{ --brand-d: (#[0-9a-f]{6}); --brand-l: (#[0-9a-f]{6}); \\}`));
    assert.ok(m, `в brand.css нет цвета ${color}`);
    const [, dark, light] = m;
    assert.equal(BRAND_ACCENT[color], dark, `${color}: цвет для игровых ПК отстал от brand.css`);
    // Надписи на кнопках крупные и жирные: им достаточно 3:1 (WCAG); мелкому тексту нужно 4,5:1
    const checks: Array<[string, number, number]> = [
      ['белая надпись на кнопке, тёмная тема', contrast(dark, '#ffffff'), 3],
      ['ссылка на карточке, тёмная тема', contrast(dark, '#111722'), 4.5],
      ['белая надпись на кнопке, светлая тема', contrast(light, '#ffffff'), 4.5],
      ['заголовок на фоне меню гостя', contrast(light, '#f7f5f0'), 4.2],
    ];
    for (const [what, got, need] of checks) assert.ok(got >= need, `${color}: ${what} — ${got.toFixed(2)} вместо ${need}`);
  }
});

test('адрес страницы: по названию, без чужих и служебных имён', () => {
  assert.equal(slugFrom('Клуб «Ёлка» №1'), 'klub-yolka-1');
  assert.equal(slugFrom('Go‘zal Salon'), 'gozal-salon');
  assert.equal(slugFrom('Щука и Чай'), 'shuka-i-chay');
  assert.equal(slugFrom('!!'), '');
  assert.equal(slugFrom('Payme'), '');
  for (const bad of ['admin', 'my-payme', 'click-uz', 'tillo-support', 't-illo']) assert.ok(isReserved(bad), bad);
  for (const good of ['kiber-arena', 'clickers', 'tillya-kafe']) assert.ok(!isReserved(good), good);
  const base = { slug: 'arena', color: 'blue', greeting: '', backdrop: 'glow' } as const;
  // Невидимые знаки и переводы строк, которыми подделывают надписи, — обычные пробелы
  assert.equal(saveBrandSchema.parse({ ...base, title: ' Кибер\u202E\n Арена ' }).title, 'Кибер Арена');
  assert.ok(!saveBrandSchema.safeParse({ ...base, title: '', slug: '-arena' }).success);
});
