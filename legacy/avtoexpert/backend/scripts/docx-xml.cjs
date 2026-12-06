// Helpers for editing word/document.xml of a .docx as text.
// Shared by markup-template.cjs and template-mbs15.cjs.

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const textOf = (xml) =>
  (xml.match(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g) ?? [])
    .map((t) => t.replace(/<[^>]+>/g, ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

/** Replaces every run of a paragraph by one run (first run's formatting) with `text`. */
function setParagraphText(p, text) {
  const runs = p.match(/<w:r(?:\s[^>]*)?>.*?<\/w:r>/gs) ?? [];
  const rPr = runs.length ? (runs[0].match(/<w:rPr>.*?<\/w:rPr>/s) ?? [''])[0] : '';
  const body = p.replace(/<w:r(?:\s[^>]*)?>.*?<\/w:r>/gs, '');
  const run = `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  return body.replace(/<\/w:p>$/, `${run}</w:p>`);
}

const paragraphs = (xml) => xml.match(/<w:p(?:\s[^>]*)?>.*?<\/w:p>/gs) ?? [];

const stats = { paragraphs: 0, deleted: 0, rows: 0 };

/** Rewrites every paragraph whose text starts with `prefix`. */
function rewrite(xml, prefix, text) {
  let hits = 0;
  const out = xml.replace(/<w:p(?:\s[^>]*)?>.*?<\/w:p>/gs, (p) => {
    if (!textOf(p).startsWith(prefix)) return p;
    hits += 1;
    return setParagraphText(p, text);
  });
  if (hits === 0) throw new Error(`paragraph not found: ${prefix}`);
  stats.paragraphs += hits;
  return out;
}

/** Deletes paragraphs from the one starting with `fromPrefix` to the one starting with `toPrefix`. */
function deleteRange(xml, fromPrefix, toPrefix) {
  const ps = paragraphs(xml);
  const from = ps.findIndex((p) => textOf(p).startsWith(fromPrefix));
  const to = ps.findIndex((p, i) => i >= from && textOf(p).startsWith(toPrefix));
  if (from < 0 || to < 0) throw new Error(`range not found: ${fromPrefix} … ${toPrefix}`);
  let out = xml;
  for (const p of ps.slice(from, to + 1)) {
    out = out.replace(p, '');
    stats.deleted += 1;
  }
  return out;
}

/** Inserts a copy of the paragraph starting with `prefix` right before/after it, with `text`. */
function cloneParagraph(xml, prefix, text, where = 'after') {
  const p = paragraphs(xml).find((x) => textOf(x).startsWith(prefix));
  if (!p) throw new Error(`paragraph not found: ${prefix}`);
  const clone = setParagraphText(p, text).replace(/ w14:paraId="[^"]*"/, '');
  return xml.replace(p, where === 'after' ? p + clone : clone + p);
}

const tables = (xml) => xml.match(/<w:tbl>.*?<\/w:tbl>/gs) ?? [];
const rowsOf = (tbl) => tbl.match(/<w:tr(?:\s[^>]*)?>.*?<\/w:tr>/gs) ?? [];
const cellsOf = (row) => row.match(/<w:tc>.*?<\/w:tc>/gs) ?? [];
const rowTextOf = (row) => cellsOf(row).map(textOf).join(' ').trim();

/** Sets the first paragraph text of each cell (`null` keeps the cell). */
function setRowTexts(row, texts) {
  const cells = cellsOf(row);
  let out = row;
  cells.forEach((cell, i) => {
    if (texts[i] == null) return;
    const p = paragraphs(cell)[0];
    const next = cell.replace(p, setParagraphText(p, texts[i]));
    out = out.replace(cell, next);
  });
  stats.rows += 1;
  return out;
}

function setCellWidths(row, widths) {
  let i = 0;
  return row.replace(/<w:tcW w:w="\d+"/g, (m) => {
    const w = widths[i++];
    return w ? `<w:tcW w:w="${w}"` : m;
  });
}

/** Applies `edit(rows)` to the table whose first-row text starts with `firstRowPrefix`. */
function editTable(xml, firstRowPrefix, edit) {
  const tbl = tables(xml).find((t) => rowTextOf(rowsOf(t)[0]).startsWith(firstRowPrefix));
  if (!tbl) throw new Error(`table not found: ${firstRowPrefix}`);
  const rows = rowsOf(tbl);
  const grid = (tbl.match(/<w:gridCol w:w="(\d+)"\/>/g) ?? []).map((g) => g.match(/\d+/)[0]);
  const newRows = edit(rows, grid);
  const head = tbl.slice(0, tbl.indexOf(rows[0]));
  return xml.replace(tbl, `${head}${newRows.join('')}</w:tbl>`);
}

module.exports = {
  esc,
  textOf,
  setParagraphText,
  paragraphs,
  stats,
  rewrite,
  deleteRange,
  cloneParagraph,
  tables,
  rowsOf,
  cellsOf,
  rowTextOf,
  setRowTexts,
  setCellWidths,
  editTable,
};
