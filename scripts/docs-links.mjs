#!/usr/bin/env node
/**
 * Ссылки в документах: каждый путь к файлу проекта и каждая ссылка на соседний документ должны существовать (учебник, глава 74).
 *
 *   node scripts/docs-links.mjs          — всё, кроме истории (docs/archive, legacy)
 *   node scripts/docs-links.mjs --all    — и учебник: он описывает шаги того дня, старые имена там бывают намеренно
 *
 * Проверяются `пути/к/файлам` в обратных кавычках, которые начинаются с настоящей папки корня, и [ссылки](файл.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
const files = [...git('ls-files', '-z'), ...git('ls-files', '-z', '-o', '--exclude-standard')].filter((f) => fs.existsSync(path.join(root, f)));
const known = new Set(files);
for (const f of files) for (let d = path.dirname(f); d !== '.'; d = path.dirname(d)) known.add(d);
const tops = new Set(files.map((f) => f.split('/')[0]).filter((t) => known.has(t) && t !== 'legacy'));
const all = process.argv.includes('--all');
const docs = files.filter((f) => f.endsWith('.md') && !/^(legacy|docs\/archive)\//.test(f) && (all || !/^docs\/textbook\/\d/.test(f)));

/** Чего в git нет намеренно: собирается, ставится или кладётся на место установки */
const made = /(^|\/)(dist|node_modules|public|target|ui|data|updates|release|build)(\/|$)|\.(log|env|db)$/;
/** Путь — от корня или от любой папки над документом: README кассы пишет `scripts/…` о своей папке */
const here = (doc, p) => {
  for (let d = path.dirname(doc); ; d = path.dirname(d)) {
    if (known.has(path.normalize(path.join(d, p)))) return true;
    if (d === '.') return false;
  }
};
let bad = 0;
for (const doc of docs) {
  const text = fs.readFileSync(path.join(root, doc), 'utf8');
  text.split('\n').forEach((line, i) => {
    const miss = [];
    for (const [, raw] of line.matchAll(/`([^`\s]+)`/g)) {
      const p = raw.replace(/[:#].*$/, '').replace(/\/$/, '');
      if (!p.includes('/') || !tops.has(p.split('/')[0]) || /[<>*{}…$|()]|NNN/.test(p) || made.test(p)) continue;
      if (!here(doc, p)) miss.push(p);
    }
    for (const [, raw] of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:|#)/.test(raw)) continue;
      const p = path.normalize(path.join(path.dirname(doc), raw.replace(/#.*$/, ''))).replace(/\/$/, '');
      if (!known.has(p)) miss.push(p);
    }
    for (const p of miss) { bad++; console.log(`${doc}:${i + 1} — нет ${p}`); }
  });
}
console.log(bad ? `Сломанных ссылок: ${bad}` : `Документов ${docs.length}, все ссылки ведут на настоящие файлы`);
process.exit(bad ? 1 : 0);
