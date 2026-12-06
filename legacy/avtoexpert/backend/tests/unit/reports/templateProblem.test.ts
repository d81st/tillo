import { readFileSync } from 'node:fs';
import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { templateProblem } from '../../../src/modules/reports/reports.document.js';

const real = readFileSync(new URL('../../../templates/original_example.docx', import.meta.url));

describe('templateProblem (admin template upload)', () => {
  it('accepts the shipped template', () => {
    expect(templateProblem(real)).toBeNull();
  });

  it('rejects files that are not .docx', () => {
    expect(templateProblem(Buffer.from('hello'))).toMatch(/не файл Word/);
    const zip = new PizZip();
    zip.file('readme.txt', 'x');
    expect(templateProblem(zip.generate({ type: 'nodebuffer' }))).toMatch(/не файл Word/);
  });

  it('rejects a template with broken placeholders', () => {
    const zip = new PizZip(real);
    const xml = zip.file('word/document.xml')?.asText() ?? '';
    zip.file('word/document.xml', xml.replace('</w:body>', '<w:p><w:r><w:t>{#open_loop</w:t></w:r></w:p></w:body>'));
    expect(templateProblem(zip.generate({ type: 'nodebuffer' }))).toMatch(/не читается/);
  });

  it('rejects oversized files', () => {
    expect(templateProblem(Buffer.alloc(6 * 1024 * 1024))).toMatch(/5 МБ/);
  });
});
