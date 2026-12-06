import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_DETAILS, type CaseDetails } from './valuation.details.js';
import { isComplete, missingFields, type CaseFacts } from './valuation.completeness.js';

const facts: CaseFacts = { number: '5-1/12/26', receivedOn: '2026-12-05', carModel: 'Chevrolet Nexia', carYear: 2012, plate: '01A123BC', vin: 'KL1SF69YD7B123456', mileage: 142_000, ownerName: 'Иванов Иван', expertId: 3 };
const analog = { mileage: 120_000, price: 80_000_000, source: '' };
const full: CaseDetails = {
  ...EMPTY_DETAILS,
  carColor: 'Белый',
  bodyType: 'Седан',
  techPassport: 'AAF 0123456',
  techPassportPlace: 'ГАИ Ташкент',
  odometerStatus: 'Исправен',
  transmissionType: 'МКПП',
  productionStatus: 'В производстве',
  analogs: [analog, analog, analog],
  factoryPrice: 150_000_000,
  bargainPct: 95,
  carClass: 'B',
  hourlyRate: 120_000,
  damages: [{ part: 'Бампер', damage: 'Трещина' }],
  works: [{ name: 'Замена бампера', kind: 'repair', hours: 1, qty: 1, normN: null, price: 120_000 }],
};
const keys = (c: CaseFacts, d: CaseDetails, photos: number | null) => missingFields(c, d, photos).map((m) => m.key);

test('полное заключение — ничего не не хватает', () => {
  assert.deepEqual(keys(facts, full, 3), []);
  assert.equal(isComplete(facts, full, 1), true);
});

test('пустое дело: перечислены обязательные поля, у каждого — вкладка для перехода', () => {
  const empty: CaseFacts = { number: '', receivedOn: '2026-12-05', carModel: '', carYear: null, plate: '', vin: '', mileage: null, ownerName: '', expertId: null };
  const m = missingFields(empty, EMPTY_DETAILS, 0);
  for (const k of ['number', 'expert', 'carModel', 'carYear', 'plate', 'ownerName', 'vin', 'techPassport', 'mileage', 'productionStatus', 'hourlyRate', 'damages', 'works', 'photos']) {
    assert.ok(m.some((x) => x.key === k), k);
  }
  assert.ok(m.every((x) => x.label && ['car', 'valuation', 'works', 'parts', 'tqy', 'photos'].includes(x.tab)));
  assert.equal(m.find((x) => x.key === 'photos')?.tab, 'photos');
  assert.equal(m.find((x) => x.key === 'works')?.tab, 'works');
});

test('формат VIN, техпаспорта и номера двигателя: заполнено, но неверно — отдельная строка', () => {
  assert.deepEqual(keys({ ...facts, vin: 'KL1SF69YD7B12345I' }, full, 1), ['vinFormat']);
  assert.deepEqual(keys(facts, { ...full, techPassport: 'FFFFY66554' }, 1), ['techPassportFormat']);
  assert.deepEqual(keys(facts, { ...full, techPassport: 'aaf 0123456' }, 1), [], 'строчные буквы читаются как заглавные');
  assert.deepEqual(keys(facts, { ...full, engineNumber: '!!' }, 1), ['engineNumberFormat']);
  assert.deepEqual(keys(facts, { ...full, engineNumber: 'F16D3 1234567' }, 1), []);
});

test('пробег нужен только при исправном одометре', () => {
  assert.deepEqual(keys({ ...facts, mileage: null }, full, 1), ['mileage']);
  assert.deepEqual(keys({ ...facts, mileage: 0 }, full, 1), ['mileage'], 'нулевой пробег — не значение');
  assert.deepEqual(keys({ ...facts, mileage: null }, { ...full, odometerStatus: 'Неисправен' }, 1), []);
});

test('модель в производстве: аналоги (3 или 2 у импортной), цена нового и торг', () => {
  assert.deepEqual(keys(facts, { ...full, analogs: [analog, analog] }, 1), ['analogs']);
  assert.deepEqual(keys(facts, { ...full, analogs: [analog, analog], isLocal: false }, 1), []);
  assert.deepEqual(keys(facts, { ...full, analogs: [analog, analog, { mileage: null, price: 80_000_000, source: '' }] }, 1), ['analogs'], 'у аналога нет пробега');
  assert.deepEqual(keys(facts, { ...full, factoryPrice: null, bargainPct: null }, 1), ['factoryPrice', 'bargainPct']);
});

test('снятая с производства: год снятия; аналоги — только если считается УТС', () => {
  const stopped: CaseDetails = { ...full, productionStatus: 'Снят с производства', analogs: [], factoryPrice: null, bargainPct: null };
  assert.deepEqual(keys(facts, stopped, 1), ['productionStopYear']);
  assert.deepEqual(keys(facts, { ...stopped, productionStopYear: 2018 }, 1), []);
  const withTqy = { ...stopped, productionStopYear: 2018, tqy: { excluded: false, elements: [], paintedElements: null, fullPaint: true, disassembly: { full: false, front: false, rear: false }, geometry: null } };
  assert.deepEqual(keys(facts, withTqy, 1), ['analogs']);
  assert.deepEqual(keys(facts, { ...withTqy, tqy: { ...withTqy.tqy, excluded: true } }, 1), [], 'УТС исключена — аналоги не нужны');
});

test('фото: без хранилища файлов (null) не требуем; работы — обычные или окраска', () => {
  assert.deepEqual(keys(facts, full, null), []);
  assert.deepEqual(keys(facts, full, 0), ['photos']);
  const onlyPaint = { ...full, works: [], paint: [{ name: 'Бампер', paintHours: 2, polishHours: 1, paintPrice: 1, polishPrice: 1 }] };
  assert.deepEqual(keys(facts, onlyPaint, 1), ['works'], 'одной окраски мало — нужна хотя бы одна ремонтная работа, как в AvtoExpert');
  assert.deepEqual(keys(facts, { ...full, works: [], paint: [] }, 1), ['works']);
});

test('правила строк, ручного износа и обязательных полей из формы AvtoExpert Pro', () => {
  assert.deepEqual(keys(facts, { ...full, transmissionType: '' }, 1), ['transmissionType']);
  assert.deepEqual(keys({ ...facts, ownerName: 'Иванов' }, full, 1), ['ownerNameFormat']);
  // строки: нормо-часы больше нуля, цены запчастей и материалов больше нуля
  const work = full.works[0];
  assert.deepEqual(keys(facts, { ...full, works: [{ ...work, hours: 0 }] }, 1), ['workHours']);
  assert.deepEqual(keys(facts, { ...full, works: [{ ...work, hours: null, price: 100_000 }] }, 1), [], 'ручная сумма без часов допустима');
  assert.deepEqual(keys(facts, { ...full, paint: [{ name: 'Капот', paintHours: 0, polishHours: 0, paintPrice: 0, polishPrice: 0 }] }, 1), ['paintHours']);
  assert.deepEqual(keys(facts, { ...full, parts: [{ name: 'Фара', qty: 1, price: 0 }] }, 1), ['partPrice']);
  assert.deepEqual(keys(facts, { ...full, materials: [{ name: 'Грунт', qty: 0.5, unit: 'кг', price: 0 }] }, 1), ['materialPrice']);
  // год снятия с производства
  const stopped = { ...full, productionStatus: 'Снят с производства', analogs: [], factoryPrice: null, bargainPct: null };
  assert.deepEqual(keys(facts, { ...stopped, productionStopYear: 1900 }, 1), ['productionStopYearRange']);
  assert.deepEqual(keys(facts, { ...stopped, productionStopYear: new Date().getFullYear() + 1 }, 1), ['productionStopYearRange']);
  // ручной износ: нужно состояние и границы шкалы (прил. 10), не меньше 35%
  assert.deepEqual(keys(facts, { ...full, manualWearPct: 60 }, 1), ['wearCondition']);
  assert.deepEqual(keys(facts, { ...full, manualWearPct: 60, wearCondition: 'conditional' }, 1), []);
  assert.deepEqual(keys(facts, { ...full, manualWearPct: 40, wearCondition: 'conditional' }, 1), ['manualWearRange']);
  assert.deepEqual(keys(facts, { ...full, manualWearPct: 20, wearCondition: 'very_good' }, 1), ['manualWearRange'], 'ниже 35% вручную не ставят');
});
