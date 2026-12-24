import assert from 'node:assert/strict';
import { test } from 'node:test';
import PizZip from 'pizzip';

// Набор модуля при загрузке читает настройки сервера (база, ключ подписи). Тесту бланка база не нужна — до загрузки
// подставляем заглушки (соединение с базой пул открывает только при первом запросе, а запросов здесь нет)
process.env.DATABASE_URL ??= 'postgresql://unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ??= 'conclusion-test-secret-conclusion-test';
const { docxText, makePng, renderDocx, unknownTags } = await (await import('@hub/kit')).docxTools();
const { CONCLUSION_KIND, conclusionKind, sampleParts } = await import('./conclusion.kind.js');
const { PHOTO_BOX, buildScope } = await import('./conclusion.scope.js');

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

test('дата заключения в бланке: своя, иначе дата оценки, иначе дата приёма', () => {
  const { c, d, t, photos } = sampleParts();
  const at = (reportedOn: string | null, valuationOn: string | null) => buildScope({ ...c, reportedOn }, { ...d, valuationOn }, t, photos);
  assert.equal(at(null, null).report_date, '2026 йил 05-декабрь');
  assert.equal(at(null, '2026-12-03').report_date, '2026 йил 03-декабрь', 'дата оценки, если даты заключения нет');
  assert.equal(at('2026-12-07', '2026-12-03').report_date, '2026 йил 07-декабрь', 'своя дата заключения главнее');
  assert.equal(at('2026-12-07', null).application_date, '2026 йил 05-декабрь', 'дата приёма остаётся датой приёма');
  assert.equal(at('2026-12-07', null).report_year, 2026);
});
