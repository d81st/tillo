// Replace plain-text fragments inside the XML parts of a .docx (word/*.xml).
// Usage: node scripts/docx-replace-text.cjs <in.docx> <out.docx> <rules.json>
// rules.json: [{ "find": "string or /regex/flags", "replace": "..." }, ...]
// Word often splits a word across several <w:t> runs; check the counts the
// script prints against your expectations before committing the result.
const fs = require('node:fs');
const PizZip = require('pizzip');

const [input, output, rulesPath] = process.argv.slice(2);
if (!input || !output || !rulesPath) {
  console.error('usage: docx-replace-text.cjs <in.docx> <out.docx> <rules.json>');
  process.exit(2);
}

const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8')).map((r) => {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(r.find);
  return { ...r, re: m ? new RegExp(m[1], m[2].includes('g') ? m[2] : `${m[2]}g`) : null };
});

const zip = new PizZip(fs.readFileSync(input));
for (const name of Object.keys(zip.files)) {
  if (!/^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(name)) continue;
  let xml = zip.file(name).asText();
  for (const rule of rules) {
    const before = xml;
    xml = rule.re ? xml.replace(rule.re, rule.replace) : xml.split(rule.find).join(rule.replace);
    const count = rule.re
      ? (before.match(rule.re) ?? []).length
      : before.split(rule.find).length - 1;
    if (count) console.log(`${name}: ${JSON.stringify(rule.find)} x${count}`);
  }
  zip.file(name, xml);
}
fs.writeFileSync(output, zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`written ${output}`);
