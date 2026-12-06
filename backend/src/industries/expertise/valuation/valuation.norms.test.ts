import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultMaterials, vehicleParts } from './valuation.data.js';
import { normColumnFor, normKind } from './valuation.norms.js';
import { normsBook, normTitleUz } from './valuation.server.js';
import { NORM_COLUMNS } from './valuation.types.js';

/** Сборник норм времени «Узавтотеххизмат» 2013 и его перевод — проверки перенесены из AvtoExpert Pro без изменений */

test('сборник норм: каждый параграф один раз, почти у всех есть часы', async () => {
  const book = await normsBook();
  const numbers = book.norms.map((x) => x.n);
  assert.equal(new Set(numbers).size, numbers.length);
  assert.equal(book.norms.length, 782);
  assert.deepEqual(book.models, [...NORM_COLUMNS]);
  // Несколько параграфов пусты в самом сборнике (416, коврик багажника); талоны ТО (раздел XXV) — отметки вместо часов
  const empty = book.norms.filter((x) => !x.section.startsWith('XXV') && Object.keys(x.hours).length === 0).map((x) => x.n);
  assert.ok(empty.length < 10);
});

test('сборник норм: известные значения, деталь и операция разделены', async () => {
  const byN = async (n: number) => (await normsBook()).norms.find((x) => x.n === n);
  const n431 = await byN(431);
  assert.equal(n431?.part, 'Передняя панель щитка в сборе');
  assert.equal(n431?.operation, 'ремонт №2');
  assert.deepEqual([n431?.hours.nexia_sohc, n431?.hours.lacetti, n431?.hours.captiva], [2.06, 2.4, 2.8]);
  const n666 = await byN(666);
  assert.deepEqual([n666?.part, n666?.operation], ['Крыло переднее', 'ремонт №1']);
  const n682 = await byN(682);
  assert.deepEqual([n682?.hours.matiz, n682?.hours.epica], [2.5, 3.4]);
  // У Дамаса нет капота: нормы в его колонке нет
  assert.equal((await byN(655))?.hours.damas, undefined);
});

test('колонка сборника для модели: своя или аналог по классу', () => {
  const cases: Array<[string, 'A' | 'D' | 'E' | 'SUV1', string, boolean]> = [
    ['Daewoo Nexia', 'D', 'nexia_sohc', false],
    ['Chevrolet Gentra', 'D', 'lacetti', false],
    ['Chevrolet Matiz', 'A', 'matiz', false],
    ['Chevrolet Damas', 'A', 'damas', false],
    ['Chevrolet Nexia 3', 'D', 'lacetti', true],
    ['Chevrolet Cobalt', 'D', 'lacetti', true],
    ['Chevrolet Malibu', 'E', 'epica', true],
    ['Kia Sportage', 'SUV1', 'captiva', true],
  ];
  for (const [model, cls, column, byAnalog] of cases) {
    const r = normColumnFor(model, cls);
    assert.deepEqual([r?.column, r?.byAnalog], [column, byAnalog], model);
  }
  assert.equal(normColumnFor('Unknown', null), null);
});

test('вид нормы: снятие, ремонт, геометрия, окраска, полировка', async () => {
  const kindOf = async (n: number) => {
    const norm = (await normsBook()).norms.find((x) => x.n === n);
    if (!norm) throw new Error(`нет нормы ${n}`);
    return normKind(norm);
  };
  assert.equal(await kindOf(420), 'removal'); // рычаг стеклоочистителя — снятие и установка
  assert.equal(await kindOf(475), 'removal'); // передняя панель — замена
  assert.equal(await kindOf(658), 'repair'); // капот — ремонт №4
  assert.equal(await kindOf(381), 'geometry'); // устранение перекоса проёма
  assert.equal(await kindOf(683), 'paint'); // капот — окраска Б
  assert.equal(await kindOf(751), 'polish'); // полировка капота
});

test('материалы по умолчанию: 15 позиций с единицами', () => {
  const { materials } = defaultMaterials();
  assert.equal(materials.length, 15);
  assert.deepEqual(materials[0], { name: 'Грунтовка', unit: 'кг', qty: 1, price: 100000 });
});

test('части автомобиля и виды повреждений для акта осмотра', () => {
  const v = vehicleParts();
  assert.equal(v.parts.length, 62);
  assert.equal(v.damages.length, 10);
  assert.ok(v.parts.every((p) => p.uz && p.ru));
});

test('перевод сборника норм: у каждой нормы узбекский заголовок без обрывков', async () => {
  for (const norm of (await normsBook()).norms) {
    const title = await normTitleUz(norm);
    assert.ok(title.trim().length > 0);
    // Узбекские слова, а не русский оригинал (совпасть может только одно слово, одинаковое в обоих языках, например «Механизм»)
    const ru = norm.operation ? `${norm.part.replace(/\.$/, '')} — ${norm.operation}` : norm.part;
    if (title === ru) assert.ok(!ru.trim().includes(' '), `${norm.n}: ${ru}`);
    assert.ok(!/для авт|ля Epica|ва\(сн/.test(title), `${norm.n}: ${title}`);
  }
});

test('«деталь — операция» и готовый заголовок для разорванных норм', async () => {
  const book = await normsBook();
  const wash = book.norms.find((n) => n.n === 1);
  assert.equal(wash && (await normTitleUz(wash)), 'Автомобиль — умумий ювиш');
  const roof = book.norms.find((n) => n.n === 756);
  assert.equal(roof && (await normTitleUz(roof)), 'Том — силлиқлаш');
});

test('подсказка класса по модели: известные модели — класс, неизвестные — null', async () => {
  const { suggestCarClass } = await import('./valuation.norms.js');
  assert.equal(suggestCarClass('Chevrolet Nexia 3'), 'D', 'в списке моделей Nexia 3 — класс D (хотя норм времени для неё в сборнике нет)');
  assert.equal(suggestCarClass('Chevrolet Onix'), 'D');
  assert.equal(suggestCarClass('Chevrolet Tracker'), 'SUV1');
  assert.equal(suggestCarClass('Hyundai Tucson'), 'SUV1');
  assert.equal(suggestCarClass('Daewoo Nexia'), 'D');
  assert.equal(suggestCarClass('Chevrolet Lacetti'), 'D');
  assert.equal(suggestCarClass('Chevrolet Spark'), 'A');
  assert.equal(suggestCarClass('Damas'), 'A');
  assert.equal(suggestCarClass('Chevrolet Captiva'), 'SUV2');
  assert.equal(suggestCarClass('Chevrolet Malibu 2'), 'E');
  assert.equal(suggestCarClass('Chevrolet Cobalt'), 'D');
  assert.equal(suggestCarClass('Toyota Camry'), 'E');
  assert.equal(suggestCarClass('Tesla Model 3'), null);
  assert.equal(suggestCarClass(''), null);
});
