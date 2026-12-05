import assert from 'node:assert/strict';
import { test } from 'node:test';
import PizZip from 'pizzip';
import { renderDocx, unknownTags } from '../../../core/documents/documents.docx.js';
import { docxText, makePng } from '../../../core/documents/documents.testkit.js';
import { CONCLUSION_KIND, conclusionKind } from './conclusion.kind.js';
import { PHOTO_BOX } from './conclusion.scope.js';

const opts = { imageBox: PHOTO_BOX };

test('стандартный бланк: все метки известны, документ собирается по образцу', async () => {
  const tpl = await conclusionKind.defaultTemplate!();
  assert.ok(tpl && tpl.length > 10_000, 'бланк лежит рядом с кодом');
  assert.deepEqual(unknownTags(tpl, conclusionKind.sample, opts), [], 'ни одной метки, которой нет в данных');
  const text = docxText(renderDocx(tpl, conclusionKind.sample, opts));
  assert.match(text, /5-1\/12\/26/);
  assert.match(text, /2026 йил 05-декабрь/);
  assert.match(text, /Chevrolet Nexia/);
  assert.match(text, /Бампер передний/);
  assert.match(text, /Трещина \(слева\)/);
  assert.match(text, /Эксперт Образцов/);
  assert.match(text, /“Canon EOS 250D” русумли рақамли фотоаппарат/, 'модель фотоаппарата печатается в акте осмотра');
  assert.doesNotMatch(text, /undefined|\[object|NaN/);
  assert.doesNotMatch(text, /\{[a-z_#/%^]+\}/, 'нетронутых меток нет');
});

test('фото попадают в документ, пустые места — нет; суммы и итог прописью считаются', async () => {
  const tpl = (await conclusionKind.defaultTemplate!())!;
  const withPhotos = { ...conclusionKind.sample, photo_1: makePng(800, 600), photo_2: makePng(100, 100), caption_2: 'Капот' };
  const out = renderDocx(tpl, withPhotos, opts);
  const media = Object.keys(new PizZip(out).files).filter((n) => n.startsWith('word/media/'));
  assert.equal(media.length, 2);
  assert.match(docxText(out), /Капот/);
  const total = String(conclusionKind.sample.grand_total);
  assert.match(total, /^\d{1,3}( \d{3})*$/);
  assert.ok(String(conclusionKind.sample.grand_total_words).length > 5);
  assert.equal(CONCLUSION_KIND, 'expertise_conclusion');
});
