// Marks up the pre-filled example report with docxtemplater placeholders.
// Usage: node scripts/markup-template.cjs [in.docx] [out.docx]
//   defaults: templates/original_example.docx → same file (in place)
//
// The script edits word/document.xml directly: example values are replaced by
// `{placeholders}`, example table rows become `{#loop}…{/loop}` rows, and the
// wear-formula block (whose inputs the app does not collect) is removed.
// Idempotent: a second run finds nothing left to replace.
const fs = require('node:fs');
const path = require('node:path');
const PizZip = require('pizzip');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] ?? path.join(root, 'templates', 'original_example.docx');
const output = process.argv[3] ?? input;

const {
  textOf,
  stats,
  rewrite,
  deleteRange,
  cloneParagraph,
  tables,
  rowsOf,
  rowTextOf,
  setRowTexts,
  setCellWidths,
  editTable,
} = require('./docx-xml.cjs');

// --- Markup -----------------------------------------------------------------

const zip = new PizZip(fs.readFileSync(input));
let xml = zip.file('word/document.xml').asText();

if (xml.includes('{report_number}')) {
  console.log('template already marked up, nothing to do');
  process.exit(0);
}

const CAR = '“{car_model}” русумли, давлат рақам белгиси {license_plate} бўлган';

// Title block, applicant and expert.
xml = rewrite(xml, '№ 11-2/05/07', '№ {report_number}сон');
xml = rewrite(xml, '2026 йил 11-май', '{report_date}');
xml = rewrite(
  xml,
  '2026 йил 08-май куни',
  '{application_date} куни, «INVEST EXPERT PRO» га, мулк эгаси (ишонч билдирилган шахс) томонидан “{car_model}” русумли давлат рақами {license_plate} транспорт воситасига етказилган моддий зарар миқдорини аниқлаш бўйича {application_date} кунидаги транспорт баҳолаш тадқиқотлари юзасидан эксперт фикрини бериш ҳақидаги аризаси келиб тушди.',
);
xml = rewrite(
  xml,
  'Эксперт фикрни бериш',
  'Эксперт фикрни бериш, «INVEST EXPERT PRO» нинг Нодавлат суд экспертиза ташкилоти эксперти {expert_name}га топширилган. (Х.Сулайманова номидаги Республика суд экспертиза маркази қарорига асосан берилган нодавлат суд эксперти).',
);
xml = rewrite(
  xml,
  '1. 2019 йилда ишлаб чиқарилган',
  '1. {car_year} йилда ишлаб чиқарилган “{car_model}” русумли, давлат белгиси {license_plate} рақамли, кузов рақами №{vin_code}, {body_type} двигатель рақами №{engine_number}, {car_color} рангли автомобиль, {tech_passport_place} томонидан берилган транспорт воситасини қайд этиш гувохномаси ({tech_passport}) асосида тегишлилиги бўйича {owner_name} номига рўйхатга олинган. (маълумотлар транспорт воситасининг қайд этиш гувохномаси нусхаси билан таққосланди).',
);

// Literature and tools.
xml = rewrite(
  xml,
  'Норм времени на техническое обслуживание',
  'Норм времени на техническое обслуживание и ремонт автомобилей марок “{car_model}”. Издания В. ЗАО “GM Uzbekistan” / АК “Узавтосаноат” / ОАО «Узавтотеххизмат».2010 г.',
);
xml = rewrite(
  xml,
  '“Сиёб” савдо мажмуасида',
  '“Сиёб” савдо мажмуасида ва www.olx.uz, www.avtoelon.uz интернет сайтларидан “{car_model}” русумли транспорт воситалари эхтиёт қисмларининг ўртача нархлари тўғрисидаги маълумот;',
);
xml = rewrite(xml, '“САМСУНГ” русумли', '“{camera_model}” русумли рақамли фотоаппарат');
xml = rewrite(
  xml,
  '“NEXIA” русумли, 70/D043KB давлат рақам белгили',
  '“{car_model}” русумли, {license_plate} давлат рақам белгили автомашинага етказилган моддий зарар миқдори аниқлаш бўйича.',
);
xml = rewrite(
  xml,
  '1. Экспертизага тақдим этилган',
  `1. Экспертизага тақдим этилган {car_year} йилда ишлаб чиқарилган ${CAR} транспорт воситаси бўйича эксперт томонидан кўздан кечирилган маълумотлар асосида тузилди.`,
);

// Identification table: values + extra rows (passport, body, production, market value).
xml = editTable(xml, '“NEXIA” РУСУМЛИ', (rows) => {
  const [title, ...data] = rows;
  const values = [
    '{owner_name}',
    '№{vin_code}',
    '№{engine_number}',
    '{car_year} йил',
    '{mileage} км ({odometer_status})',
    '{car_color}',
    '{transmission_type}',
  ];
  const out = [
    setRowTexts(title, ['“{car_model}” РУСУМЛИ, ДАВЛАТ РАҚАМИ {license_plate}']),
    ...data.map((row, i) => setRowTexts(row, [null, null, values[i]])),
  ];
  const extra = [
    ['Кузов тури', '{body_type}'],
    ['Техник паспорт', '{tech_passport}, {tech_passport_place}'],
    ['Ишлаб чиқариш ҳолати', '{production_status}'],
    ['Аналог №1 (босиб ўтган масофа / нарх)', '{analog1_mileage} км / {analog1_price} сўм'],
    ['Аналог №2 (босиб ўтган масофа / нарх)', '{analog2_mileage} км / {analog2_price} сўм'],
    ['Аналог №3 (босиб ўтган масофа / нарх)', '{analog3_mileage} км / {analog3_price} сўм'],
    ['Аналогларнинг ўртача нархи', '{average_price} сўм'],
    ['Эскириш', '{depreciation_pct}%'],
    ['Эскиришни ҳисобга олган бозор қиймати', '{market_price} сўм'],
  ];
  for (const [label, value] of extra) {
    out.push(setRowTexts(data[0], [null, label, value]).replace(/ w14:paraId="[^"]*"/g, ''));
  }
  return out;
});

// Exterior inspection paragraphs.
xml = rewrite(
  xml,
  '1. “NEXIA” русумли, давлат рақам белгиси',
  `1. ${CAR} автомобиль табий ёруғликда буюртмачи иштирокида эксперт томонидан кўздан кечирилди ва суратга олинди (фотосуратлар №1-6).`,
);
xml = rewrite(
  xml,
  '“NEXIA” русумли, давлат рақам белгиси 70/D043KB бўлган автомобиль ташқи',
  `${CAR} автомобиль ташқи кўздан кечирилганда транспорт воситасининг ЙТХ натижасида пластик деформация сабабли 2 жадвалда келтирилган эхтиёт қисмлар тўлиқ яросизлиги сабабли алмаштириш таълаб этилади.`,
);
// Mileage-by-method paragraph only when the odometer is faulty.
xml = rewrite(
  xml,
  'Транспорт воситасида носозликлар мавжудлиги сабабли',
  'Транспорт воситасида носозликлар мавжудлиги сабабли автомобилнинг босиб ўтилган масофасини “Установление стоимости автомототранспортных средств, величины затрат на их восстановление Ташкент – 2014 год”, методик қўлланманинг 3.2.11.-бандига асосан, транспорт воситасининг ишлаб чиқарилган йилиги нисбатан ушбу турдаги автомобиллар учун 1 (бир) йиллик ўртача босиб ўтилган масофаси жисмоний шахслар фойдаланувида бўлганда ўртача 18 минг км, деб белгиланган: ({report_year} – {car_year}) = {years_in_use} йил, 18 х {years_in_use} й = {mileage_by_method} км.ни ташкил этиши асосли деб олинади.',
);
xml = cloneParagraph(xml, 'Транспорт воситасида носозликлар', '{#odometer_faulty}', 'before');
xml = cloneParagraph(xml, 'Транспорт воситасида носозликлар', '{/odometer_faulty}', 'after');
xml = rewrite(
  xml,
  '“NEXIA” русумли, транспорт воситасини таъмирлашда',
  '“{car_model}” русумли, транспорт воситасини таъмирлашда ҳар бир соатига тўланадиган иш ҳақи – {hourly_rate} сўм:',
);

// Table 1: repair works (one loop row) and paint works (two loop rows per item).
xml = editTable(xml, '1 Кузовнинг', (rows) => [
  setRowTexts(rows[0], [
    '{#repair_works}{idx}',
    '{part_name} ({part_type})',
    '{complexity}',
    '1',
    '{price}',
    '{price}{/repair_works}',
  ]),
]);
xml = editTable(xml, 'Кузов ташқи қисимини б', (rows) => [
  setRowTexts(rows[0], ['{#paint_works}{idx}', '{part_name} — бўёқлаш', '', '1', '{paint_price}', '{paint_price}']),
  setRowTexts(rows[1], ['', '{part_name} — силлиқлаш (полировка)', '', '1', '{polish_price}', '{polish_price}{/paint_works}']),
  setRowTexts(rows[2], ['Жами: сўм', '{works_total}']),
]);

// Table 2: spare parts — clone a materials row as the loop row, keep the total.
const materialsTable = tables(xml).find((t) => rowTextOf(rowsOf(t)[1] ?? '').startsWith('1 Грунтовка'));
const materialsRow = rowsOf(materialsTable)[1];
xml = editTable(xml, '№ Эхтиёт қисмларининг', (rows, grid) => [
  rows[0],
  setCellWidths(
    setRowTexts(materialsRow, ['{#spare_parts}{idx}', '{name}', '{qty}', '{price}', '{sum}{/spare_parts}']),
    grid,
  ).replace(/ w14:paraId="[^"]*"/g, ''),
  setRowTexts(rows[1], [null, '{spare_parts_total}']),
]);

// Wear: the app collects a single depreciation percentage, so the detailed
// formula block is dropped and the conclusion uses that value.
xml = deleteRange(
  xml,
  'Автомобилнинг алмаштириш талаб этиладиган эҳтиёт қисмларининг емирилиши',
  'Автомобиль эгаларининг сонини',
);
xml = rewrite(
  xml,
  'Шундай қилиб, «NEXIA»',
  'Шундай қилиб, «{car_model}» русумли автомобилининг эҳтиёт қисмлари емирилиши {depreciation_pct}% га тенг қилиб олинди.',
);
xml = rewrite(xml, 'С зч нов –', 'С зч нов – янги эҳтиёт қисмларнинг қиймати – {spare_parts_total} сўм;');
xml = rewrite(xml, 'И – «NEXIA»', 'И – «{car_model}» автомобили емирилишининг фоизи – {depreciation_pct}%.');
xml = rewrite(
  xml,
  'Автомобиль алмаштириш талаб этиладиган эҳтиёт қисмларининг умумий қолдиқ',
  'Автомобиль алмаштириш талаб этиладиган эҳтиёт қисмларининг умумий қолдиқ қиймати унинг емирилишини инобатга олган ҳолда {spare_parts_with_wear} сўмни ташкил қилади.',
);

// Table 4: materials.
xml = editTable(xml, '№ Номи Сони', (rows) => [
  rows[0],
  setRowTexts(rows[1], ['{#materials}{idx}', '{name}', '{qty}', '{price}', '{sum}{/materials}']),
  setRowTexts(rows[rows.length - 1], [null, '{materials_total}']),
]);

// Synthesis and conclusion.
xml = rewrite(
  xml,
  'Юқоридаги хисоб китоблардан',
  `Юқоридаги хисоб китоблардан келиб чиққан холда, {car_year} йилда ишлаб чиқарилган ${CAR}, транспорт воситасига содир бўлган йўл-транспорт ходисаси натижасида, етказилган шикастлари бўйича моддий зарар миқдори автомобиль товар куринишини пасайиши нарҳини ва жисмоний эскиришини инобатга олган ҳолда ҳисобланганда: {works_total} + {spare_parts_with_wear} + {materials_total} = {grand_total} ({grand_total_words}) сўмни ташкил эташи аниқланди.`,
);
xml = rewrite(
  xml,
  '2019 йилда ишлаб чиқарилган “NEXIA”',
  `{car_year} йилда ишлаб чиқарилган ${CAR} автомобилга содир бўлган йўл-транспорт ҳодисаси натижасида, етказилган моддий зарар миқдори {grand_total} ({grand_total_words}) сўмни ташкил этади.`,
);
xml = rewrite(xml, 'Тагаев Ж.К', '{expert_name}');

zip.file('word/document.xml', xml);
fs.writeFileSync(output, zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`written ${output}`, stats);
