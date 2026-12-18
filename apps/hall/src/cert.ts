import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

/**
 * Собственный сертификат кассы. Касса создаёт его один раз (ключ P-256, действует 20 лет) и хранит в своей базе: копия базы,
 * поставленная на другой компьютер кассы, сохраняет доверие программ на игровых ПК. Программа ПК при подключении кодом
 * запоминает отпечаток сертификата и дальше не верит никому, кто его не предъявил (подмена кассы в сети не пройдёт).
 *
 * Сборка сертификата X.509 вручную (DER) — без внешних пакетов: небольшой и проверяемый тестами кусок кода
 * (разбор — openssl и .NET, рукопожатие — Node и .NET).
 */

export interface TlsIdentity {
  /** Закрытый ключ, PEM (PKCS#8) */
  key: string;
  /** Сертификат, PEM */
  cert: string;
}

const der = (tag: number, body: Buffer): Buffer => {
  const n = body.length;
  const len = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, body]);
};
const seq = (...parts: Buffer[]) => der(0x30, Buffer.concat(parts));
const set = (...parts: Buffer[]) => der(0x31, Buffer.concat(parts));
const oid = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
const utf8 = (s: string) => der(0x0c, Buffer.from(s, 'utf8'));
const octets = (b: Buffer) => der(0x04, b);
const bool = (v: boolean) => der(0x01, Buffer.from([v ? 0xff : 0x00]));
const utcTime = (d: Date) => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z', 'ascii'));

/** Расширение: идентификатор, критичность, значение */
const ext = (idHex: string, critical: boolean, value: Buffer) => seq(oid(idHex), ...(critical ? [bool(true)] : []), octets(value));

/** ecdsa-with-SHA256 */
const SIG_ALG = seq(oid('2a8648ce3d040302'));

const pem = (label: string, derBytes: Buffer) => `-----BEGIN ${label}-----\n${derBytes.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;

/** Новый сертификат: имя «Tillo Hall <club>», действует с вчера на 20 лет, для localhost и 127.0.0.1 (адрес кассы в сети — по отпечатку) */
export function createIdentity(club = 'Tillo', now = new Date()): TlsIdentity {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x01; // положительное число без лишних нулей
  const name = seq(set(seq(oid('550403'), utf8(`Tillo Hall ${club}`.slice(0, 60)))));
  const from = new Date(now.getTime() - 86_400_000);
  const to = new Date(Date.UTC(now.getUTCFullYear() + 20, now.getUTCMonth(), now.getUTCDate()));
  const san = seq(der(0x82, Buffer.from('localhost')), der(0x87, Buffer.from([127, 0, 0, 1])));
  const extensions = der(
    0xa3,
    seq(
      ext('551d13', true, seq()), // basicConstraints: не центр сертификации
      ext('551d0f', true, der(0x03, Buffer.from([0x07, 0x80]))), // keyUsage: digitalSignature
      ext('551d25', false, seq(oid('2b06010505070301'))), // extKeyUsage: serverAuth
      ext('551d11', false, san),
    ),
  );
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([0x02]))), // версия v3
    der(0x02, serial),
    SIG_ALG,
    name,
    seq(utcTime(from), utcTime(to)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  );
  const signature = sign('sha256', tbs, { key: privateKey, dsaEncoding: 'der' });
  const certDer = seq(tbs, SIG_ALG, der(0x03, Buffer.concat([Buffer.from([0x00]), signature])));
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: pem('CERTIFICATE', certDer) };
}

/** Отпечаток сертификата: SHA-256 от его DER в верхнем регистре, пары через двоеточие — так показывают браузеры и Windows */
export function fingerprint(certPem: string): string {
  const body = certPem.replace(/-----[^-]+-----|\s/g, '');
  const hex = createHash('sha256').update(Buffer.from(body, 'base64')).digest('hex').toUpperCase();
  return hex.match(/../g)!.join(':');
}

/** Ключ и сертификат подходят друг другу (проверка при чтении из базы) */
export function identityValid(id: TlsIdentity | null): id is TlsIdentity {
  if (!id?.key || !id.cert) return false;
  try {
    const priv: KeyObject = createPrivateKey(id.key);
    const pub = createPublicKey(id.cert);
    return pub.export({ type: 'spki', format: 'der' }).equals(createPublicKey(priv).export({ type: 'spki', format: 'der' }));
  } catch {
    return false;
  }
}
