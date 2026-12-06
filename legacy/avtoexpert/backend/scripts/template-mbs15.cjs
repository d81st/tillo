// Updates the marked-up conclusion template to the MBS-15 (2025) valuation:
// bargaining coefficient instead of the old "depreciation", wear formulas,
// labour markup rows, the mileage-by-method paragraph and conditional analog rows.
// Run after markup-template.cjs. Idempotent.
// Usage: node scripts/template-mbs15.cjs [in.docx] [out.docx]
const fs = require('node:fs');
const path = require('node:path');
const PizZip = require('pizzip');
const {
  stats,
  rewrite,
  cloneParagraph,
  tables,
  rowsOf,
  rowTextOf,
  setRowTexts,
} = require('./docx-xml.cjs');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] ?? path.join(root, 'templates', 'original_example.docx');
const output = process.argv[3] ?? input;

const zip = new PizZip(fs.readFileSync(input));
let xml = zip.file('word/document.xml').asText();

if (xml.includes('{bargain_pct}')) {
  console.log('template already updated for MBS-15, nothing to do');
  process.exit(0);
}
if (!xml.includes('{depreciation_pct}')) {
  throw new Error('run markup-template.cjs first');
}

const stripIds = (s) => s.replace(/ w14:paraId="[^"]*"/g, '').replace(/ w14:textId="[^"]*"/g, '');

/** Replaces the table that contains `marker` with `edit(rows)` (header rows kept). */
function editTableContaining(marker, edit) {
  const tbl = tables(xml).find((t) => t.includes(marker));
  if (!tbl) throw new Error(`table not found: ${marker}`);
  const rows = rowsOf(tbl);
  const newRows = edit(rows);
  const head = tbl.slice(0, tbl.indexOf(rows[0]));
  xml = xml.replace(tbl, `${head}${newRows.join('')}</w:tbl>`);
}

const findRow = (rows, prefix) => {
  const row = rows.find((r) => rowTextOf(r).startsWith(prefix));
  if (!row) throw new Error(`row not found: ${prefix}`);
  return row;
};

// 1. Identification table: mileage text, conditional analog rows, bargaining
//    coefficient, market value and vehicle wear.
editTableContaining('{analog1_mileage}', (rows) =>
  rows.flatMap((row) => {
    const text = rowTextOf(row);
    if (text.startsWith('Спидометр')) return [setRowTexts(row, [null, null, '{mileage_text}'])];
    for (const n of [1, 2, 3]) {
      if (text.startsWith(`Аналог №${n}`)) {
        return [
          setRowTexts(row, [
            `{#has_analog${n}}`,
            null,
            `{analog${n}_mileage} км / {analog${n}_price} сўм{/has_analog${n}}`,
          ]),
        ];
      }
    }
    if (text.startsWith('Аналогларнинг ўртача нархи')) {
      return [setRowTexts(row, ['{#has_market}', null, '{average_price} сўм{/has_market}'])];
    }
    if (text.startsWith('Эскириш {depreciation_pct}')) {
      return [
        setRowTexts(row, ['{#has_market}', 'Савдолашиш коэффициенти', '{bargain_pct}%{/has_market}']),
      ];
    }
    if (text.startsWith('Эскиришни ҳисобга олган бозор қиймати')) {
      const market = setRowTexts(row, [
        '{#has_market}',
        'Бозор қиймати (Бсот)',
        '{market_price} сўм{/has_market}',
      ]);
      const wear = stripIds(
        setRowTexts(row, ['{#has_wear}', 'Автомобилнинг емирилиши', '{vehicle_wear_pct}%{/has_wear}']),
      );
      return [market, wear];
    }
    return [row];
  }),
);

// 2. Faulty odometer: mileage by method from MBS-15, appendix 9.
xml = rewrite(
  xml,
  'Транспорт воситасида носозликлар мавжудлиги сабабли',
  'Транспорт воситасида носозликлар мавжудлиги сабабли автомобилнинг босиб ўтилган масофаси 15-сон МБС “Транспорт воситалари қийматини баҳолаш” методикасининг 9-иловасига асосан аниқланди: ушбу турдаги автомобиллар учун 1 (бир) йиллик ўртача босиб ўтилган масофа {avg_annual_mileage} минг км; ({report_year} – {car_year}) = {years_in_use} йил, {avg_annual_mileage} минг км × {years_in_use} йил = {mileage_by_method} км.ни ташкил этиши асосли деб олинади.',
);

// 3. Works table: subtotal, labour markup (cars older than 5 years) and total.
editTableContaining('{works_total}', (rows) => {
  const total = rows[rows.length - 1];
  return [
    ...rows.slice(0, -1),
    stripIds(setRowTexts(total, ['{#has_markup}Жами ҚҚС билан: сўм', '{works_subtotal}{/has_markup}'])),
    stripIds(
      setRowTexts(total, ['{#has_markup}Устама {labor_markup_pct}%: сўм', '{labor_markup_sum}{/has_markup}']),
    ),
    setRowTexts(total, ['{works_total_label}: сўм', '{works_total}']),
  ];
});

// 4. Wear block before the spare-parts wear conclusion.
const CONCLUSION = 'Шундай қилиб, «{car_model}»';
const wearBlock = [
  '{#wear_by_price}',
  'Автомобилнинг емирилиши унинг бозор қийматининг ўзгаришига қараб қуйидаги формула орқали ҳисобланади (15-сон МБС методикасининг 59-банди):',
  'И = (Ц нов. – Ц оц.) × 100 / Ц нов. = ({factory_price} – {market_price}) × 100 / {factory_price} = {vehicle_wear_pct}%',
  'Бунда: Ц нов. – баҳоланаётган автомобилга мос келадиган янги автомобилнинг бозор баҳоси – {factory_price} сўм; Ц оц. – баҳоланаётган автомобилнинг бозор баҳоси – {market_price} сўм.',
  '{/wear_by_price}',
  '{#wear_combined}',
  'Автомобилнинг жамланган емирилиши қуйидаги формула орқали ҳисобланади (15-сон МБС методикасининг 57-банди):',
  'И = (1 – (1 – Ифиз / 100) × (1 – Иф / 100) × (1 – Иэк / 100)) × 100 = {vehicle_wear_pct}%',
  'Ифиз – табиий жисмоний емирилиш (62-банд): Ифиз = (Иб + Ик) × А = ({base_wear_pct} + {mileage_wear_pct}) × {region_coef} = {physical_wear_calc_pct}%{physical_wear_note}.',
  'Бунда: Иб = И2 × Дф = {annual_wear_pct} × {years_in_use} = {base_wear_pct}%, И2 – {car_class} классидаги автомобилнинг йиллик емирилиши (8-илова), Дф – ҳақиқий хизмат муддати; Ик – босиб ўтилган масофанинг ўртача йиллик масофадан ({avg_annual_mileage} минг км, 9-илова) оғишига тузатиш; А – ҳудуд коэффициенти (7-илова).',
  'Иф – функционал (маънавий) емирилиш (65-банд) – {functional_wear_pct}%: ишлаб чиқаришдан тўхтатилганидан кейин {years_since_stop} йил – {m1_pct}%; эҳтиёт қисмлар ишлаб чиқарилиши тўхтатилгани – {m2_pct}%; аввалги ЙТҲ – {m3_pct}%; эгалари сони учтадан ортиқ – {m4_pct}%.',
  'Иэк – иқтисодий эскириш (66-банд) – {economic_wear_pct}%.',
  '{/wear_combined}',
];
for (const line of wearBlock) xml = cloneParagraph(xml, CONCLUSION, line, 'before');

xml = rewrite(
  xml,
  CONCLUSION,
  'Шундай қилиб, «{car_model}» русумли автомобилининг эҳтиёт қисмлари емирилиши {parts_wear_pct}% деб қабул қилинди{parts_wear_note}.',
);
xml = rewrite(
  xml,
  'И – «{car_model}» автомобили',
  'И – «{car_model}» автомобили эҳтиёт қисмлари емирилишининг фоизи – {parts_wear_pct}%.',
);

if (xml.includes('{depreciation_pct}')) throw new Error('depreciation_pct is still referenced');

zip.file('word/document.xml', xml);
fs.writeFileSync(output, zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`written ${output}`, stats);
