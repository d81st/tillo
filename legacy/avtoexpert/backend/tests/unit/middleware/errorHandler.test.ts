import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorHandler } from '../../../src/common/middleware/errorHandler.js';

function buildTestApp() {
  const app = express();
  app.use(express.json({ limit: '10b' }));
  app.post('/echo', (req, res) => {
    res.json({ body: req.body ?? null });
  });
  app.get('/boom', () => {
    throw new Error('boom');
  });
  app.use(errorHandler);
  return app;
}

let server: ReturnType<ReturnType<typeof express>['listen']>;
let baseUrl = '';

beforeAll(async () => {
  server = buildTestApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function call(method: string, path: string, body?: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  return { status: res.status, body: await res.json() };
}

describe('errorHandler: request body errors', () => {
  it('answers 400 invalid_json for a literal "null" JSON body', async () => {
    const res = await call('POST', '/echo', 'null');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'invalid_json' });
  });

  it('answers 400 invalid_json for malformed JSON', async () => {
    const res = await call('POST', '/echo', '{"a":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'invalid_json' });
  });

  it('answers 413 payload_too_large for an oversized body', async () => {
    const res = await call('POST', '/echo', JSON.stringify({ text: 'x'.repeat(100) }));

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'payload_too_large' });
  });

  it('accepts a POST without a body', async () => {
    const res = await call('POST', '/echo');

    expect(res.status).toBe(200);
  });

  it('still answers 500 for unexpected errors', async () => {
    const res = await call('GET', '/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });
});
