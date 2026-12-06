import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  fingerprintSimilarity,
  isDuplicatePhoto,
  photoFingerprint,
} from '../../../src/modules/reports/reports.photo.fingerprint.js';

/** Картинка с градиентом и прямоугольником: разные `seed` дают разные снимки. */
async function picture(seed: number, width = 640, height = 480) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" x2="1">
      <stop offset="0" stop-color="#${(seed * 2654435761 % 0xffffff).toString(16).padStart(6, '0')}"/>
      <stop offset="1" stop-color="#fff"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <rect x="${(seed * 97) % (width / 2)}" y="${(seed * 53) % (height / 2)}"
      width="${width / 3}" height="${height / 4}" fill="#000"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

describe('photoFingerprint', () => {
  it('finds the same photo after re-encoding and resizing', async () => {
    const original = await picture(7);
    const smaller = await sharp(original).resize(320).jpeg({ quality: 60 }).toBuffer();
    const a = await photoFingerprint(original);
    const b = await photoFingerprint(smaller);
    expect(Buffer.from(a, 'base64')).toHaveLength(256);
    expect(isDuplicatePhoto(a, b)).toBe(true);
    const brighter = await sharp(original).modulate({ brightness: 1.15 }).toBuffer();
    expect(isDuplicatePhoto(a, await photoFingerprint(brighter))).toBe(true);
  });

  it('tells different photos apart', async () => {
    const a = await photoFingerprint(await picture(7));
    const b = await photoFingerprint(await picture(8));
    expect(isDuplicatePhoto(a, b)).toBe(false);
  });

  it('does not treat a cropped photo as the same one', async () => {
    const original = await picture(7);
    const cropped = await sharp(original)
      .extract({ left: 160, top: 0, width: 480, height: 480 })
      .resize(640, 480)
      .toBuffer();
    const a = await photoFingerprint(original);
    expect(isDuplicatePhoto(a, await photoFingerprint(cropped))).toBe(false);
  });

  it('rates identical fingerprints as fully similar', async () => {
    const a = await photoFingerprint(await picture(3));
    expect(fingerprintSimilarity(a, a)).toBeCloseTo(1);
    expect(fingerprintSimilarity(a, '')).toBe(0);
  });
});
