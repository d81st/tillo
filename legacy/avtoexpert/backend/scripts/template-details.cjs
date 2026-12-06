// MBS-15 audit fixes in the conclusion template: optional vehicle data rows
// (p. 605.15: manufacturer, modification, engine, paint type, seats and doors),
// sources of the analog prices (p. 605.12), several workshops for the hourly
// rate (p. 605.56) and small text fixes («30-1/09/07 сон», «Ж.К.-га»).
// Run after template-tqy.cjs. Idempotent.
// Usage: node scripts/template-details.cjs [in.docx] [out.docx]
const fs = require('node:fs');
const path = require('node:path');
const PizZip = require('pizzip');
const {
  stats,
  textOf,
  paragraphs,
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

if (xml.includes('{#has_manufacturer}')) {
  console.log('template already has the vehicle details, nothing to do');
  process.exit(0);
}
if (!xml.includes('{#has_tqy}')) throw new Error('run template-tqy.cjs first');

const stripIds = (s) => s.replace(/ w14:paraId="[^"]*"/g, '').replace(/ w14:textId="[^"]*"/g, '');

// 1. Identification table: optional rows and analog sources.
const tbl = tables(xml).find((t) => t.includes('{analog1_mileage}'));
if (!tbl) throw new Error('identification table not found');
const rows = rowsOf(tbl);
const sample = rows.find((r) => rowTextOf(r).startsWith('Мулк эгаси'));
if (!sample) throw new Error('row not found: Мулк эгаси');
const optional = (key, label, value) =>
  stripIds(setRowTexts(sample, [`{#${key}}`, label, `${value}{/${key}}`]));
const after = {
  'Мулк эгаси': [
    optional('has_manufacturer', 'Ишлаб чиқарувчи', '{manufacturer}'),
    optional('has_modification', 'Модификацияси, комплектацияси', '{modification_text}'),
  ],
  'Двигатель рақами': [optional('has_engine_specs', 'Двигатель', '{engine_specs}')],
  Ранги: [optional('has_paint_type', 'Бўёқ тури', '{paint_type}')],
  'Кузов тури': [optional('has_seats_doors', 'Ўриндиқлар ва эшиклар сони', '{seats_doors_text}')],
};
const newRows = rows.flatMap((row) => {
  const text = rowTextOf(row);
  for (const n of [1, 2, 3]) {
    if (text.includes(`Аналог №${n} (`)) {
      return [
        setRowTexts(row, [
          null,
          null,
          `{analog${n}_mileage} км / {analog${n}_price} сўм{analog${n}_source_text}{/has_analog${n}}`,
        ]),
      ];
    }
  }
  const key = Object.keys(after).find((k) => text.startsWith(k));
  return key ? [row, ...after[key]] : [row];
});
const head = tbl.slice(0, tbl.indexOf(rows[0]));
xml = xml.replace(tbl, `${head}${newRows.join('')}</w:tbl>`);

// 2. Literature: every workshop the hourly rate was taken from.
const STO = '“Samavtotexxizmat” техник хизмат кўрсатиш станциясида';
xml = cloneParagraph(xml, STO, '{#hourly_sources}', 'before');
xml = cloneParagraph(xml, STO, '{/hourly_sources}', 'after');
xml = rewrite(
  xml,
  STO,
  '“{name}” техник хизмат кўрсатиш станциясида 1 соатига тўланадиган иш ҳақи тўғрисидаги маълумот{rate_text};',
);

// 3. Small text fixes: a space before «сон»; a hyphen before the case suffix
//    after initials (Uzbek orthography for abbreviations: «Ж.К.-га»).
const fixes = [
  ['{report_number}сон', '{report_number} сон'],
  ['{expert_name}га', '{expert_name}-га'],
];
for (const [from, to] of fixes) {
  if (!xml.includes(from)) throw new Error(`text not found: ${from}`);
  xml = xml.split(from).join(to);
  stats.paragraphs += 1;
}

if (paragraphs(xml).some((p) => textOf(p).includes('Samavtotexxizmat'))) {
  throw new Error('the fixed workshop is still referenced');
}
zip.file('word/document.xml', xml);
fs.writeFileSync(output, zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`written ${output}`, stats);
