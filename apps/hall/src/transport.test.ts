import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { connect as netConnect } from 'node:net';
import { after, describe, test } from 'node:test';
import WebSocket from 'ws';
import { AgentHub } from './agents.js';
import { createHallServer } from './api.js';
import { createIdentity, fingerprint, identityValid } from './cert.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { Staff } from './staff.js';
import { listenMux, redirectResponse, portIsFree } from './transport.js';

/** Шифрование связи кассы: сертификат, один порт для открытого (только свой компьютер) и шифрованного соединения */

describe('сертификат кассы', () => {
  test('настоящий сертификат X.509: разбирается, подписан своим ключом, 20 лет, отпечаток совпадает', () => {
    const id = createIdentity('Rampage');
    const x = new X509Certificate(id.cert);
    assert.match(x.subject, /CN=Tillo Hall Rampage/);
    assert.equal(x.verify(x.publicKey), true, 'подпись верна');
    assert.equal(x.ca, false);
    assert.match(x.subjectAltName ?? '', /DNS:localhost/);
    assert.equal(fingerprint(id.cert), x.fingerprint256);
    const years = (new Date(x.validTo).getTime() - Date.now()) / (365.25 * 86_400_000);
    assert.ok(years > 19.5 && years < 20.5, `срок ${years} лет`);
    assert.equal(identityValid(id), true);
    assert.equal(identityValid({ key: id.key, cert: createIdentity().cert }), false, 'ключ и сертификат от разных пар');
    assert.equal(identityValid(null), false);
  });

  test('касса хранит сертификат в базе: он тот же при каждом чтении и после перезапуска; испорченный выпускается заново', () => {
    const db = new Db(':memory:');
    const a = new Hall(db).tls;
    assert.deepEqual(new Hall(db).tls, a, 'после перезапуска кассы — тот же');
    db.run(`UPDATE settings SET value = 'мусор' WHERE key = 'tls'`);
    const b = new Hall(db).tls;
    assert.notEqual(b.cert, a.cert);
    assert.equal(identityValid(b), true);
    db.close();
  });
});

describe('один порт: свой компьютер — открыто, остальные — только шифрованно', () => {
  const db = new Db(':memory:');
  const hall = new Hall(db);
  const hub = new AgentHub(hall, { pingMs: 60_000 });
  const staff = new Staff(db);
  const server = createHallServer({ hall, hub, staff });
  // Чужой адрес подменяем: на этом компьютере настоящего чужого подключения не сделать
  let remote = false;
  const net = listenMux(server, 0, hall.tls, { host: '127.0.0.1', isLocal: () => !remote, firstByteMs: 300 });
  const ready = new Promise<number>((resolve) => net.once('listening', () => resolve((net.address() as AddressInfo).port)));

  after(async () => {
    await hub.close();
    await new Promise<void>((resolve) => net.close(() => resolve()));
    db.close();
  });

  const get = (https: boolean, port: number, path = '/api/status') =>
    new Promise<{ status: number; location?: string; body: string; cert?: string }>((resolve, reject) => {
      const done = (res: import('node:http').IncomingMessage, cert?: string) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, body, cert }));
      };
      const req = https
        ? httpsRequest({ host: '127.0.0.1', port, path, rejectUnauthorized: false, agent: false }, (res) => done(res, (res.socket as import('node:tls').TLSSocket).getPeerCertificate().fingerprint256))
        : httpRequest({ host: '127.0.0.1', port, path, agent: false }, (res) => done(res));
      req.on('error', reject);
      req.end();
    });

  test('с самого компьютера кассы: открытое соединение работает, шифрованное — тоже, сертификат тот, что показан администратору', async () => {
    const port = await ready;
    remote = false;
    assert.equal((await get(false, port)).status, 200);
    const s = await get(true, port);
    assert.equal(s.status, 200);
    assert.equal(s.cert, hall.tlsFingerprint.replace(/:/g, ':'), 'отпечаток сертификата — как у кассы');
    assert.equal(JSON.parse(s.body).setup, true);
  });

  test('шифрованный канал компьютеров: wss принимает программу ПК, неверный код — отказ, как и раньше', async () => {
    const port = await ready;
    const ws = new WebSocket(`wss://127.0.0.1:${port}/agent`, { rejectUnauthorized: false });
    const msg = await new Promise<{ t: string; code?: string }>((resolve, reject) => {
      ws.on('open', () => ws.send(JSON.stringify({ t: 'pair', code: '000000', machine: 'T', version: '1' })));
      ws.on('message', (d) => resolve(JSON.parse(String(d))));
      ws.on('error', reject);
    });
    assert.deepEqual([msg.t, msg.code], ['error', 'BAD_CODE']);
    ws.close();
  });

  test('чужой адрес по открытому соединению не обслуживается: переадресация на https, ws:// не принимается', async () => {
    const port = await ready;
    remote = true;
    const r = await get(false, port, '/api/status?x=1');
    assert.equal(r.status, 308);
    assert.equal(r.location, `https://127.0.0.1:${port}/api/status?x=1`);
    assert.equal(r.body, '');
    // Программа ПК по ws:// не соединяется вовсе
    const err = await new Promise<string>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/agent`);
      ws.on('open', () => resolve('открыто'));
      ws.on('error', (e) => resolve(e.message));
    });
    assert.match(err, /308|Unexpected server response/);
    // А шифрованное с чужого адреса — работает
    assert.equal((await get(true, port)).status, 200);
    remote = false;
  });

  test('молчащее соединение закрывается, мусор не роняет кассу', async () => {
    const port = await ready;
    const closed = new Promise<void>((resolve) => {
      const s = netConnect(port, '127.0.0.1');
      s.on('close', () => resolve());
      s.on('error', () => {});
    });
    await closed;
    const junk = netConnect(port, '127.0.0.1');
    junk.on('error', () => {});
    junk.write(Buffer.from([0x16, 0x03, 0x01, 0xff, 0xff, 0x00]));
    await new Promise((r) => setTimeout(r, 100));
    junk.destroy();
    assert.equal((await get(false, port)).status, 200, 'касса жива');
  });

  test('переадресация: хост берётся из запроса без лишних знаков', () => {
    const r = redirectResponse(Buffer.from('GET /a/b HTTP/1.1\r\nHost: 192.168.1.10:4780\r\n\r\n')).toString();
    assert.match(r, /^HTTP\/1\.1 308 /);
    assert.match(r, /Location: https:\/\/192\.168\.1\.10:4780\/a\/b\r\n/);
    const evil = redirectResponse(Buffer.from('GET / HTTP/1.1\r\nHost: a.example\r\nX: y\r\n\r\n')).toString();
    assert.doesNotMatch(evil, /\r\nX:/);
    assert.match(redirectResponse(Buffer.from('GET / HTTP/1.1\r\n\r\n')).toString(), /^HTTP\/1\.1 400 /);
    assert.match(redirectResponse(Buffer.from('GET / HTTP/1.1\r\nHost: x\r\nevil\r\n\r\n')).toString(), /Location: https:\/\/x\//);
  });

  test('занятый порт виден заранее: вторая касса базу первой не откроет', async () => {
    assert.equal(await portIsFree(await ready), false);
    assert.equal(await portIsFree(0), true);
  });
});
