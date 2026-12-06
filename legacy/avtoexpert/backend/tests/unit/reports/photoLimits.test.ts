import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { openImage } from '../../../src/modules/reports/reports.photo.compress.js';

describe('photo pixel limit', () => {
  it('отказывается декодировать картинку больше заданного числа точек', async () => {
    const png = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .png()
      .toBuffer();

    await expect(openImage(png, 10).metadata()).rejects.toThrow(/pixel limit/i);
    await expect(openImage(png).metadata()).resolves.toMatchObject({
      width: 64,
      height: 64,
    });
  });
});
