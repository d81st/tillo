// MBS-15 (2025) final touches of the conclusion template: the TQY section
// (утрата товарной стоимости, methodology p. 88–100, appendix 13) with its own
// table, the TQY term in the synthesis, and the literature list (MBS-15 instead
// next to the 2010 methodology, which stays at the expert's request; the 2013 norms
// book with the model whose norms were used).
// Run after template-works.cjs. Idempotent.
// Usage: node scripts/template-tqy.cjs [in.docx] [out.docx]
const fs = require('node:fs');
const path = require('node:path');
const PizZip = require('pizzip');
const {
  stats,
  esc,
  textOf,
  paragraphs,
  rewrite,
  cloneParagraph,
  tables,
  rowsOf,
  cellsOf,
  setParagraphText,
} = require('./docx-xml.cjs');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] ?? path.join(root, 'templates', 'original_example.docx');
const output = process.argv[3] ?? input;

const zip = new PizZip(fs.readFileSync(input));
let xml = zip.file('word/document.xml').asText();

if (xml.includes('{#has_tqy}')) {
  console.log('template already has the TQY section, nothing to do');
  process.exit(0);
}
if (!xml.includes('{#removal_works}')) throw new Error('run template-works.cjs first');

const stripIds = (s) => s.replace(/ w14:paraId="[^"]*"/g, '').replace(/ w14:textId="[^"]*"/g, '');

// --- 1. TQY table: built from the materials table (same borders and fonts),
//        three columns «№ | Таъмирлаш таъсири | КУТС, %».
const matTbl = tables(xml).find((t) => t.includes('{#materials}'));
if (!matTbl) throw new Error('materials table not found');
const [head, loop, total] = rowsOf(matTbl);
const grid = (matTbl.match(/<w:gridCol w:w="(\d+)"\/>/g) ?? []).map((g) => Number(g.match(/\d+/)[0]));
const [g0, g1, g2, g3, g4] = grid;
const wide = g1 + g2 + g3;

/** Keeps cells 0, 1 and 4 of a five-cell row; cell 1 absorbs the width of 1–3. */
function threeCells(row, texts) {
  const cells = cellsOf(row);
  const pick = [cells[0], cells[1].replace(/<w:tcW w:w="\d+"/, `<w:tcW w:w="${wide}"`), cells[4]];
  const body = pick
    .map((c, i) => {
      const p = paragraphs(c)[0];
      return c.replace(p, setParagraphText(p, texts[i]));
    })
    .join('');
  const start = row.slice(0, row.indexOf(cells[0]));
  return stripIds(`${start}${body}</w:tr>`);
}

function totalRow(row, texts) {
  const cells = cellsOf(row);
  const first = cells[0]
    .replace(/<w:gridSpan w:val="\d+"\/>/, '<w:gridSpan w:val="2"/>')
    .replace(/<w:tcW w:w="\d+"/, `<w:tcW w:w="${g0 + wide}"`);
  const body = [first, cells[1]]
    .map((c, i) => {
      const p = paragraphs(c)[0];
      return c.replace(p, setParagraphText(p, texts[i]));
    })
    .join('');
  const start = row.slice(0, row.indexOf(cells[0]));
  return stripIds(`${start}${body}</w:tr>`);
}

const tblHead = matTbl
  .slice(0, matTbl.indexOf(head))
  .replace(/<w:tblGrid>.*<\/w:tblGrid>/s, `<w:tblGrid><w:gridCol w:w="${g0}"/><w:gridCol w:w="${wide}"/><w:gridCol w:w="${g4}"/></w:tblGrid>`);
const tqyTable = `${tblHead}${[
  threeCells(head, ['№', 'Таъмирлаш таъсири (13-илова, 1-жадвал)', 'КУТС, %']),
  threeCells(loop, ['{#tqy_lines}{idx}', '{label}', '{pct}{/tqy_lines}']),
  totalRow(total, ['Жами ΣКУТС: %', '{tqy_pct}']),
].join('')}</w:tbl>`;
stats.rows += 3;

// --- 2. TQY section before the synthesis.
const SYNTH = 'С И Н Т Е З';
const anchor = paragraphs(xml).find((p) => textOf(p).startsWith(SYNTH));
if (!anchor) throw new Error('synthesis paragraph not found');
const BODY = 'Юқоридаги хисоб китоблардан'; // ordinary body paragraph used as a style sample
const sample = paragraphs(xml).find((p) => textOf(p).startsWith(BODY));
if (!sample) throw new Error('body paragraph not found');
const para = (text) => stripIds(setParagraphText(sample, text));
const section = [
  para('{#has_tqy}'),
  para(
    'Автомобиль товар қийматининг йўқотилиши (ТҚЙ, УТС) 15-сон МБС “Транспорт воситалари қийматини баҳолаш” методикасининг 88–100-бандлари ва 13-иловасига асосан аниқланади. 91-бандга мувофиқ ТҚЙ транспорт воситасининг ишлаб чиқарилганига 5 йилдан ортиқ вақт ўтган ва эксплуатацион эскириши 35 фоиздан ошган ҳолдагина ҳисобланмайди; «{car_model}» транспорт воситаси {car_year} йилда ишлаб чиқарилган ({years_in_use} йил), эскириши {vehicle_wear_pct}%.',
  ),
  para('Таъмирлаш таъсирлари бўйича ТҚЙ коэффициентлари:'),
  para('5-жадвал.'),
  tqyTable,
  para(
    'СУТС = СКТС × ΣКУТС / 100% = {tqy_car_value} × {tqy_pct} / 100 = {tqy_amount} сўм, бунда СКТС – транспорт воситасининг шикастланиш вақтидаги бозор қиймати – {tqy_car_value} сўм.',
  ),
  para(
    'Демак, {car_year} йилда ишлаб чиқарилган “{car_model}” русумли, давлат рақам белгиси {license_plate} бўлган транспорт воситасининг товар қийматининг йўқотилиши (УТС) {tqy_amount} сўмни ташкил этади.',
  ),
  para('{/has_tqy}'),
  para('{#tqy_not_applicable}'),
  para('Автомобиль товар қийматининг йўқотилиши ҳисобланмайди: {tqy_reason}.'),
  para('{/tqy_not_applicable}'),
].join('');
xml = xml.replace(anchor, section + anchor);

// --- 3. Synthesis: the TQY term (empty when there is no TQY).
if (!xml.includes('{materials_total} = {grand_total}')) throw new Error('synthesis sum not found');
xml = xml.replace('{materials_total} = {grand_total}', '{materials_total}{tqy_term} = {grand_total}');

// --- 4. Literature.
const MBS = 'Ўзбекистон Республикасининг “Ягона миллий бахолаш стандарти”';
xml = cloneParagraph(
  xml,
  MBS,
  '“Транспорт воситалари қийматини баҳолаш” 15-сон Миллий баҳолаш стандарти (15-сон МБС) ва унинг методикаси, Адлия вазирлиги томонидан 2025 йил 5 июндаги 3487-2-сон билан давлат рўйхатидан ўтказилган;',
  'after',
);
xml = rewrite(
  xml,
  'Норм времени на техническое обслуживание',
  'Нормы времени на техническое обслуживание и ремонт автомобилей производства ЗАО “GM Uzbekistan”. ОАО «Узавтотеххизмат», издание IV, Ташкент, 2013 г.; для «{car_model}» применены нормы модели {norms_model};',
);

if (xml.includes(esc('{materials_total} = {grand_total}'))) throw new Error('synthesis not updated');
zip.file('word/document.xml', xml);
fs.writeFileSync(output, zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`written ${output}`, stats);
