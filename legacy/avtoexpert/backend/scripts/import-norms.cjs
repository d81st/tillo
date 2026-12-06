// Imports «Нормы времени на ТО и ремонт автомобилей ЗАО "GM Узбекистан"»
// (ОАО «Узавтотеххизмат», издание IV, 2013) from the .docx into
// data/norms-2013.json. The source document is not stored in the repo.
// Usage: node scripts/import-norms.cjs <norms.docx> [out.json]
const fs = require('node:fs');
const path = require('node:path');
const PizZip = require('pizzip');

const [input, outArg] = process.argv.slice(2);
if (!input) {
  console.error('usage: import-norms.cjs <norms.docx> [out.json]');
  process.exit(2);
}
const output = outArg ?? path.resolve(__dirname, '..', 'data', 'norms-2013.json');

/** Column order of the norms tables (columns 3..13). */
const MODELS = [
  'nexia_sohc',
  'damas',
  'tico',
  'matiz',
  'matiz_best',
  'spark',
  'nexia_dohc',
  'lacetti',
  'captiva',
  'tacuma',
  'epica',
];

const xml = new PizZip(fs.readFileSync(input)).file('word/document.xml').asText();
const textOf = (s) =>
  (s.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) ?? [])
    .map((t) => t.replace(/<[^>]+>/g, ''))
    .join('')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** Splits «Деталь - операция. Описание» into part and operation. */
function splitName(name) {
  const head = name.split('. ')[0];
  const m = /^(.*?)\s*[-–—]\s*(.*)$/.exec(head);
  return m ? { part: m[1].trim(), operation: m[2].trim().replace(/\.$/, '') } : { part: head.trim(), operation: '' };
}

const norms = [];
let section = '';
let group = '';
let lastPart = '';
for (const tbl of xml.match(/<w:tbl>.*?<\/w:tbl>/gs) ?? []) {
  for (const tr of tbl.match(/<w:tr(?:\s[^>]*)?>.*?<\/w:tr>/gs) ?? []) {
    const cells = (tr.match(/<w:tc>.*?<\/w:tc>/gs) ?? []).map(textOf);
    const n = cells[0];
    if (/^\d+$/.test(n) && cells[1] && cells[1] !== '2') {
      const hours = {};
      MODELS.forEach((model, i) => {
        const v = Number.parseFloat((cells[i + 2] ?? '').replace(',', '.'));
        if (Number.isFinite(v)) hours[model] = v;
      });
      let { part, operation } = splitName(cells[1]);
      if (/^то же/i.test(part)) {
        operation = splitName(cells[1].replace(/^то же\s*/i, 'x ')).operation || operation;
        part = lastPart;
      } else {
        lastPart = part;
      }
      norms.push({ n: Number(n), section, group, part, operation, name: cells[1], hours });
    } else {
      const texts = cells.filter(Boolean);
      if (texts.length === 1) {
        if (/^[IVXХ]+\./.test(texts[0])) {
          section = texts[0].replace(/^[IVXХ]+/, (r) => r.replace(/Х/g, 'X'));
          group = '';
        } else {
          group = texts[0];
        }
      }
    }
  }
}

const doc = {
  source:
    'Нормы времени на техническое обслуживание и ремонт автомобилей производства ЗАО "GM Узбекистан". ОАО «Узавтотеххизмат», издание IV, Ташкент, 2013',
  models: MODELS,
  markup: { over5to8Years: 10, over8Years: 20, notFor: ['окраска', 'антикоррозийная обработка', 'диагностика', 'детали на клею'] },
  norms,
};
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(doc, null, 1)}\n`);
console.log(`written ${output}: ${norms.length} norms`);
