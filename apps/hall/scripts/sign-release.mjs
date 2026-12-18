// Подпись выпуска программы ПК: две вещи в папку --out — TilloPc-<версия>.exe и TilloPc-<версия>.release.json.
//   node scripts/sign-release.mjs --exe pc/out/TilloPc.exe --version 0.1.57 --out release [--notes "что нового"]
// Закрытый ключ берётся из переменной окружения RELEASE_SIGNING_KEY (base64 от PEM; секрет GitHub Actions). В клубе его нет.
// Папку кладут в «updates» рядом с базой кассы (Настройки → Клуб → «Обновление программы на ПК»).
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const exe = arg('exe');
const version = arg('version');
const out = arg('out');
const notes = arg('notes') ?? '';
const raw = process.env.RELEASE_SIGNING_KEY ?? '';
if (!exe || !version || !out) {
  console.error('Использование: node scripts/sign-release.mjs --exe <файл> --version <1.2.3> --out <папка> [--notes <текст>]');
  process.exit(2);
}
if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}(\.\d{1,4})?$/.test(version)) {
  console.error('Версия — числа через точку: 1.2.3');
  process.exit(2);
}
if (!raw.trim()) {
  console.error('Нет закрытого ключа выпусков: переменная RELEASE_SIGNING_KEY пуста');
  process.exit(3);
}
const key = createPrivateKey(Buffer.from(raw.trim(), 'base64').toString('utf8'));
const body = readFileSync(exe);
const manifest = {
  product: 'pc',
  version,
  file: `TilloPc-${version}.exe`,
  size: statSync(exe).size,
  sha256: createHash('sha256').update(body).digest('hex'),
  notes: notes.slice(0, 500),
  signature: '',
};
// Та же строка, что проверяют касса (src/updates.ts: releaseText) и программа ПК (ProgramUpdate.ReleaseText)
const text = `tillo-release|pc|${manifest.version}|${manifest.sha256}|${manifest.size}`;
manifest.signature = sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
mkdirSync(out, { recursive: true });
copyFileSync(exe, join(out, manifest.file));
writeFileSync(join(out, `TilloPc-${version}.release.json`), JSON.stringify(manifest, null, 2));
console.log(`Выпуск ${version} подписан: ${manifest.file}, ${manifest.size} байт`);
