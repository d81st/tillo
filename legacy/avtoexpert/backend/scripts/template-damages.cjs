// Акт осмотра в заключении: таблица повреждённых частей сразу после фразы
// «…қуйидаги жадвалда келтирилган қисмлари шкастланганлиги аниқланди:»,
// у которой в образце не было самой таблицы. Три столбца:
// «№ | Шикастланган қисм | Шикастланиш тури», строки — {#damages}.
// Run after template-details.cjs. Idempotent.
// Usage: node scripts/template-damages.cjs [in.docx] [out.docx]
const fs = require('node:fs');
const path = require('node:path');
const PizZip = require('pizzip');
const { stats, textOf, paragraphs, setParagraphText, tables, rowsOf, cellsOf } = require('./docx-xml.cjs');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] ?? path.join(root, 'templates', 'original_example.docx');
const output = process.argv[3] ?? input;

const zip = new PizZip(fs.readFileSync(input));
let xml = zip.file('word/document.xml').asText();

if (xml.includes('{#damages}')) {
  console.log('template already has the damages table, nothing to do');
  process.exit(0);
}

const stripIds = (s) => s.replace(/ w14:paraId="[^"]*"/g, '').replace(/ w14:textId="[^"]*"/g, '');

// Таблица по образцу таблицы материалов (те же рамки и шрифты).
const matTbl = tables(xml).find((t) => t.includes('{#materials}'));
if (!matTbl) throw new Error('materials table not found');
const [head, loop] = rowsOf(matTbl);
const grid = (matTbl.match(/<w:gridCol w:w="(\d+)"\/>/g) ?? []).map((g) => Number(g.match(/\d+/)[0]));
const [g0, g1, g2, g3, g4] = grid;
const partW = g1 + g2;
const damageW = g3 + g4;

/** Три ячейки из пяти: № (0), часть (1, ширина 1–2), вид повреждения (4, ширина 3–4). */
function threeCells(row, texts) {
  const cells = cellsOf(row);
  const pick = [
    cells[0],
    cells[1].replace(/<w:tcW w:w="\d+"/, `<w:tcW w:w="${partW}"`),
    cells[4].replace(/<w:tcW w:w="\d+"/, `<w:tcW w:w="${damageW}"`),
  ];
  const body = pick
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
  .replace(
    /<w:tblGrid>.*<\/w:tblGrid>/s,
    `<w:tblGrid><w:gridCol w:w="${g0}"/><w:gridCol w:w="${partW}"/><w:gridCol w:w="${damageW}"/></w:tblGrid>`,
  );
const damagesTable = `${tblHead}${[
  threeCells(head, ['№', 'Шикастланган қисм', 'Шикастланиш тури']),
  threeCells(loop, ['{#damages}{idx}', '{part}', '{damage}{/damages}']),
].join('')}</w:tbl>`;
stats.rows += 2;

const PHRASE = 'шкастланганлиги аниқланди:';
const anchor = paragraphs(xml).find((p) => textOf(p).includes(PHRASE));
if (!anchor) throw new Error('damage phrase not found');
xml = xml.replace(anchor, anchor + damagesTable);

zip.file('word/document.xml', xml);
fs.writeFileSync(output, zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`written ${output}`, stats);
