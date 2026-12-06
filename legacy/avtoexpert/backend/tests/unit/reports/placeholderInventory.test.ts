import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';

/**
 * Guards the placeholder inventory of `templates/original_example.docx`:
 * the six photo slots with captions, the five repeating groups, and the scalar
 * placeholders the generator fills (see `buildRenderData` in reports.document.ts).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const templatePath = path.join(backendRoot, 'templates', 'original_example.docx');
const readmePath = path.join(backendRoot, 'templates', 'README.md');

const PHOTO_TOKENS = [1, 2, 3, 4, 5, 6].flatMap((n) => [`{%photo_${n}}`, `{caption_${n}}`]);
const LOOPS = [
  'removal_works',
  'repair_works',
  'has_paint',
  'has_polish',
  'spare_parts',
  'materials',
  'odometer_faulty',
  'has_tqy',
  'tqy_lines',
  'tqy_not_applicable',
  'has_manufacturer',
  'has_modification',
  'has_engine_specs',
  'has_paint_type',
  'has_seats_doors',
  'hourly_sources',
];
const REQUIRED_SCALARS = [
  'expert_name',
  'report_number',
  'report_date',
  'application_date',
  'car_model',
  'car_year',
  'car_color',
  'body_type',
  'license_plate',
  'owner_name',
  'tech_passport',
  'vin_code',
  'engine_number',
  'transmission_type',
  'production_status',
  'analog1_price',
  'analog2_price',
  'analog3_price',
  'bargain_pct',
  'market_price',
  'vehicle_wear_pct',
  'parts_wear_pct',
  'mileage_text',
  'mileage_by_method',
  'labor_markup_sum',
  'works_total_label',
  'hourly_rate',
  'paint_hours',
  'paint_sum',
  'polish_hours',
  'polish_sum',
  'works_total',
  'spare_parts_total',
  'spare_parts_with_wear',
  'materials_total',
  'tqy_pct',
  'tqy_amount',
  'tqy_term',
  'norms_model',
  'analog1_source_text',
  'engine_specs',
  'rate_text',
  'grand_total',
  'grand_total_words',
];
const FORBIDDEN_LEGACY_TOKENS = ['{#photos}', '{/photos}', '{%image}', '{caption}'];

/** Token → occurrences, scanning document/header/footer parts with tags stripped. */
function extractPlaceholders(buffer: Buffer): Map<string, number> {
  const zip = new PizZip(buffer);
  const partNames = Object.keys(zip.files).filter((n) =>
    /^word\/(document|header\d*|footer\d*)\.xml$/.test(n),
  );
  const tokens = new Map<string, number>();
  for (const name of partNames) {
    const text = (zip.file(name)?.asText() ?? '').replace(/<[^>]+>/g, '');
    for (const m of text.matchAll(/\{[#/%^]?[^{}]+\}/g)) {
      tokens.set(m[0], (tokens.get(m[0]) ?? 0) + 1);
    }
  }
  return tokens;
}

describe('template placeholder inventory', () => {
  const extracted = extractPlaceholders(readFileSync(templatePath));

  it('has each of the 12 photo slot/caption tokens exactly once', () => {
    for (const token of PHOTO_TOKENS) {
      expect(extracted.get(token), token).toBe(1);
    }
  });

  it('has balanced loop tags for every repeating group', () => {
    for (const loop of LOOPS) {
      expect(extracted.get(`{#${loop}}`), loop).toBe(1);
      expect(extracted.get(`{/${loop}}`), loop).toBe(1);
    }
  });

  it('contains every scalar placeholder the generator fills', () => {
    const missing = REQUIRED_SCALARS.filter((key) => !extracted.has(`{${key}}`));
    expect(missing).toEqual([]);
  });

  it('contains none of the legacy append-loop tokens', () => {
    for (const token of FORBIDDEN_LEGACY_TOKENS) {
      expect(extracted.has(token)).toBe(false);
    }
  });

  it('no {%photo_K} or {caption_K} outside 1..6', () => {
    const offending = [...extracted.keys()].filter((token) => {
      const m = token.match(/^\{(?:%photo|caption)_(\d+)\}$/);
      return m && (Number(m[1]) < 1 || Number(m[1]) > 6);
    });
    expect(offending).toEqual([]);
  });

  it('templates/README.md lists the photo tokens', () => {
    const readme = readFileSync(readmePath, 'utf8');
    for (const token of PHOTO_TOKENS) {
      expect(readme).toContain(token);
    }
  });
});
