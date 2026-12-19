import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { documentCache, RENDER_LIMIT } from './documents.cache.js';
import { fitInBox, openDocx, renderDocx, unknownTags } from './documents.docx.js';
import { docxText, makeDocx, makePng } from './documents.testkit.js';
import PizZip from 'pizzip';

const sample = { number: '5-1/12/26', owner: 'Иванов Иван', items: [{ idx: 1, name: 'Бампер' }, { idx: 2, name: 'Капот' }], paid: true };

test('сборка: поля, повторяющиеся строки и условия; чего нет в данных — пустое место', () => {
  const tpl = makeDocx(['Заключение № {number}, владелец {owner}', '{#items}{idx}. {name}{/items}', '{#paid}Оплачено{/paid}{^paid}Не оплачено{/paid}', 'Цвет: {color}']);
  const out = docxText(renderDocx(tpl, sample));
  assert.match(out, /Заключение № 5-1\/12\/26, владелец Иванов Иван/);
  assert.match(out, /1\. Бампер/);
  assert.match(out, /2\. Капот/);
  assert.match(out, /Оплачено/);
  assert.doesNotMatch(out, /Не оплачено/);
  assert.match(out, /Цвет:\s*$/, 'нет данных — пусто, а не «undefined»');
  assert.doesNotMatch(renderDocx(tpl, { ...sample, paid: false }).toString('latin1'), /undefined/);
  assert.match(docxText(renderDocx(tpl, { ...sample, paid: false })), /Не оплачено/);
});

test('данные с разметкой не ломают документ: служебные знаки экранируются', () => {
  const tpl = makeDocx(['Владелец: {owner}']);
  const out = docxText(renderDocx(tpl, { owner: 'Иванов <b>&</b> "Сын"' }));
  assert.equal(out, 'Владелец: Иванов &lt;b&gt;&amp;&lt;/b&gt; &quot;Сын&quot;');
});

test('опечатка в метке находится по образцу данных', () => {
  assert.deepEqual(unknownTags(makeDocx(['{number} {owner} {#items}{name}{/items}']), sample), []);
  assert.deepEqual(unknownTags(makeDocx(['{nmber} {owner} {#items}{nme}{/items}']), sample), ['nmber', 'nme']);
});

test('негодные файлы отклоняются понятным текстом', () => {
  const bad = (b: Buffer, re: RegExp) => assert.throws(() => openDocx(b), (e: Error & { code?: string }) => re.test(e.message) && e.code === 'TEMPLATE_INVALID');
  bad(Buffer.from('просто текст, а не документ'.repeat(10)), /не файл Word/);
  bad(Buffer.concat([Buffer.from('PK'), Buffer.alloc(200, 1)]), /повреждён/);
  bad(makeDocx(['x'], { 'word/vbaProject.bin': 'macro' }), /макросы/);
  // zip без текста документа
  const noDoc = makeDocx(['x']);
  assert.doesNotThrow(() => openDocx(noDoc));
  // неправильная разметка: список не закрыт
  assert.throws(() => renderDocx(makeDocx(['{#items}{name}']), sample), (e: Error & { code?: string }) => e.code === 'TEMPLATE_INVALID' && /ошибка в метках/.test(e.message));
  assert.throws(() => unknownTags(makeDocx(['{number']), sample), (e: Error & { code?: string }) => e.code === 'TEMPLATE_INVALID');
});

beforeEach(() => documentCache.reset());

test('кэш: тот же документ отдаётся готовым, новый шаблон его сбрасывает; сборки ограничены по частоте', async () => {
  let renders = 0;
  const render = async () => Buffer.from(`doc${++renders}`);
  const a = await documentCache.getOrRender('1:k:7:h1:t1', 'u1', render);
  const b = await documentCache.getOrRender('1:k:7:h1:t1', 'u1', render);
  assert.deepEqual([a.cached, b.cached, renders], [false, true, 1]);
  assert.equal((await documentCache.getOrRender('1:k:7:h2:t1', 'u1', render)).cached, false, 'содержимое изменилось — новая сборка');
  // двойной нажим: две одинаковые сборки одновременно — собирается одна
  const [x, y] = await Promise.all([documentCache.getOrRender('1:k:8:h1:t1', 'u2', render), documentCache.getOrRender('1:k:8:h1:t1', 'u2', render)]);
  assert.equal(x.buffer.toString(), y.buffer.toString());
  assert.equal(renders, 3);
  documentCache.invalidate('1:k:');
  assert.equal((await documentCache.getOrRender('1:k:7:h1:t1', 'u1', render)).cached, false, 'шаблон сменился — кэш сброшен');
  // предел: не больше RENDER_LIMIT новых сборок в минуту на сотрудника, из памяти — без предела
  for (let i = 0; i < RENDER_LIMIT; i++) await documentCache.getOrRender(`2:k:${i}:h:t`, 'u3', render);
  await assert.rejects(() => documentCache.getOrRender('2:k:99:h:t', 'u3', render), (e: Error & { code?: string }) => e.code === 'RATE_LIMIT');
  assert.equal((await documentCache.getOrRender('2:k:0:h:t', 'u3', render)).cached, true);
  await documentCache.getOrRender('2:k:99:h:t', 'u4', render);
});

test('картинки: метка {%имя} вставляет изображение, пустое значение — ничего; размер вписывается без увеличения', () => {
  const tpl = makeDocx(['Фото: {%photo_1}', 'Подпись: {caption_1}', 'Второе: {%photo_2}']);
  const box = [300, 200] as const;
  const out = renderDocx(tpl, { photo_1: makePng(600, 100), photo_2: '', caption_1: 'Бампер' }, { imageBox: box });
  const zip = new PizZip(out);
  const media = Object.keys(zip.files).filter((n) => n.startsWith('word/media/'));
  assert.equal(media.length, 1, 'вставлена одна картинка, пустое место — без картинки');
  const xml = zip.file('word/document.xml')!.asText();
  assert.match(xml, /<wp:extent cx="2857500" cy="476250"/, '600×100 вписано в 300×200 → 300×50 px');
  assert.match(docxText(out), /Подпись: Бампер/);
  assert.deepEqual(unknownTags(tpl, { photo_1: '', photo_2: '', caption_1: '' }, { imageBox: box }), []);
  assert.deepEqual(fitInBox(100, 50, box), [100, 50], 'маленькая не растягивается');
  assert.deepEqual(fitInBox(0, 0, box), [300, 200], 'размер неизвестен — вся рамка');
  assert.deepEqual(fitInBox(3000, 1500, box), [300, 150]);
});
