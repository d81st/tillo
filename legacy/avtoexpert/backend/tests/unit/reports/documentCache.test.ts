import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '../../../src/common/errors/httpError.js';
import { documentCache, RENDER_LIMIT } from '../../../src/modules/reports/reports.cache.js';

const doc = (text: string) => async () => Buffer.from(text);

describe('documentCache', () => {
  beforeEach(() => {
    documentCache.resetForTests();
    vi.useRealTimers();
  });

  it('renders once and serves an unchanged report from memory', async () => {
    const render = vi.fn(doc('v1'));
    const first = await documentCache.getOrRender('r1', 'hash1', 'u1', render);
    const second = await documentCache.getOrRender('r1', 'hash1', 'u1', render);
    expect(render).toHaveBeenCalledTimes(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.buffer.toString()).toBe('v1');
  });

  it('renders again after the content changes', async () => {
    const render = vi.fn(doc('x'));
    await documentCache.getOrRender('r1', 'hash1', 'u1', render);
    await documentCache.getOrRender('r1', 'hash2', 'u1', render);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('allows only RENDER_LIMIT new renders a minute per person; cached ones are free', async () => {
    for (let i = 0; i < RENDER_LIMIT; i += 1) {
      await documentCache.getOrRender('r1', `h${i}`, 'u1', doc(`${i}`));
    }
    const sixth = documentCache.getOrRender('r1', 'h-new', 'u1', doc('6'));
    await expect(sixth).rejects.toBeInstanceOf(HttpError);
    await expect(documentCache.getOrRender('r1', 'h-new', 'u1', doc('6'))).rejects.toMatchObject({
      statusCode: 429,
    });
    // Готовый документ отдаётся и сверх лимита; у другого сотрудника — свой лимит.
    await expect(documentCache.getOrRender('r1', 'h0', 'u1', doc('0'))).resolves.toMatchObject({ cached: true });
    await expect(documentCache.getOrRender('r1', 'h-new', 'u2', doc('6'))).resolves.toMatchObject({ cached: false });
  });

  it('lets the limit recover after a minute', async () => {
    vi.useFakeTimers();
    for (let i = 0; i < RENDER_LIMIT; i += 1) {
      await documentCache.getOrRender('r1', `h${i}`, 'u1', doc(`${i}`));
    }
    vi.advanceTimersByTime(61_000);
    await expect(documentCache.getOrRender('r1', 'later', 'u1', doc('ok'))).resolves.toMatchObject({ cached: false });
  });

  it('joins a double click into one render', async () => {
    let release: (b: Buffer) => void = () => {};
    const render = vi.fn(() => new Promise<Buffer>((resolve) => { release = resolve; }));
    const a = documentCache.getOrRender('r1', 'h', 'u1', render);
    const b = documentCache.getOrRender('r1', 'h', 'u1', render);
    release(Buffer.from('once'));
    const [ra, rb] = await Promise.all([a, b]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(ra.buffer.toString()).toBe('once');
    expect(rb.buffer.toString()).toBe('once');
  });

  it('drops documents built with an old template', async () => {
    const render = vi.fn(doc('t'));
    await documentCache.getOrRender('r1', 'h', 'u1', render);
    documentCache.invalidateAll();
    await documentCache.getOrRender('r1', 'h', 'u1', render);
    expect(render).toHaveBeenCalledTimes(2);
  });
});
