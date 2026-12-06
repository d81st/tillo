// Updates the works tables of the conclusion template to works by norms
// («Узавтотеххизмат» 2013): rows «№ | Номи | Н/с | Сони | Нархи | Сўммаси»
// for removal/installation (table 1) and repairs, and two summary rows for
// painting and polishing. Run after template-mbs15.cjs. Idempotent.
// Usage: node scripts/template-works.cjs [in.docx] [out.docx]
const fs = require('node:fs');
const path = require('node:path');
const PizZip = require('pizzip');
const { stats, tables, rowsOf, rowTextOf, setRowTexts } = require('./docx-xml.cjs');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] ?? path.join(root, 'templates', 'original_example.docx');
const output = process.argv[3] ?? input;

const zip = new PizZip(fs.readFileSync(input));
let xml = zip.file('word/document.xml').asText();

if (xml.includes('{#removal_works}')) {
  console.log('template already has works by norms, nothing to do');
  process.exit(0);
}
if (!xml.includes('{bargain_pct}')) throw new Error('run template-mbs15.cjs first');

const stripIds = (s) => s.replace(/ w14:paraId="[^"]*"/g, '').replace(/ w14:textId="[^"]*"/g, '');

function tableContaining(marker) {
  const tbl = tables(xml).find((t) => t.includes(marker));
  if (!tbl) throw new Error(`table not found: ${marker}`);
  return tbl;
}

function replaceRows(tbl, newRows) {
  const rows = rowsOf(tbl);
  const head = tbl.slice(0, tbl.indexOf(rows[0]));
  xml = xml.replace(tbl, `${head}${newRows.join('')}</w:tbl>`);
}

const loopRow = (row, group) =>
  setRowTexts(row, [
    `{#${group}}{idx}`,
    '{part_name}',
    '{hours}',
    '{qty}',
    '{price}',
    `{sum}{/${group}}`,
  ]);

// 1. Repairs: name, norm hours, quantity, price of one work, row sum.
const repairTbl = tableContaining('{#repair_works}');
const [repairRow] = rowsOf(repairTbl);
replaceRows(repairTbl, [loopRow(repairRow, 'repair_works')]);

// 2. Table 1 «Ечиб – ўрнатиш»: header only so far; add the removal loop row.
const headerTbl = tables(xml).find((t) => rowTextOf(rowsOf(t)[0]).startsWith('№ Номи Н/с'));
if (!headerTbl) throw new Error('table not found: № Номи Н/с');
replaceRows(headerTbl, [...rowsOf(headerTbl), stripIds(loopRow(repairRow, 'removal_works'))]);

// 3. Painting: one row for painting and one for polishing (sums of norm hours).
const paintTbl = tableContaining('{#paint_works}');
const paintRows = rowsOf(paintTbl);
replaceRows(paintTbl, [
  setRowTexts(paintRows[0], [
    '{#has_paint}1',
    'Кузов ташқи қисмларини бўёқлаш: {paint_parts}',
    '{paint_hours}',
    '1',
    '{paint_sum}',
    '{paint_sum}{/has_paint}',
  ]),
  setRowTexts(paintRows[1], [
    '{#has_polish}{polish_idx}',
    'Кузов ташқи қисмларини силлиқлаш (полировка): {polish_parts}',
    '{polish_hours}',
    '1',
    '{polish_sum}',
    '{polish_sum}{/has_polish}',
  ]),
  ...paintRows.slice(2),
]);

for (const old of ['{part_type}', '{complexity}', '{#paint_works}', '{paint_price}', '{polish_price}']) {
  if (xml.includes(old)) throw new Error(`${old} is still referenced`);
}

zip.file('word/document.xml', xml);
fs.writeFileSync(output, zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`written ${output}`, stats);
