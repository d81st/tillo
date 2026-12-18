// Новая пара ключей подписи (ECDSA P-256) для Tillo: node scripts/make-signing-key.mjs license | release
//   license — подпись лицензий кассы: закрытый ключ идёт в окружение сайта (Render): LICENSE_SIGNING_KEY,
//             открытый — в apps/hall/src/keys.ts (LICENSE_PUBLIC_KEY);
//   release — подпись выпусков программы ПК и кассы: закрытый ключ идёт в секреты GitHub Actions (RELEASE_SIGNING_KEY),
//             открытый — в apps/hall/src/keys.ts (RELEASE_PUBLIC_KEY) и в apps/hall/pc/src/TilloPc.Core/ReleaseKey.cs.
// Закрытый ключ нигде, кроме нужного хранилища секретов, не хранится и в чат не вставляется: скрипт пишет его в файл рядом
// (<имя>.private.b64), который после переноса в секреты удаляется. Открытый ключ секретом не является — его печатаем на экран.
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, writeFileSync } from 'node:fs';

const name = process.argv[2];
if (!['license', 'release'].includes(name ?? '')) {
  console.error('Использование: node scripts/make-signing-key.mjs license | release');
  process.exit(2);
}
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const file = `${name}.private.b64`;
// Одной строкой (base64 от PEM): так ключ удобно класть в переменную окружения и в секреты
writeFileSync(file, Buffer.from(priv).toString('base64') + '\n', { mode: 0o600 });
try {
  chmodSync(file, 0o600);
} catch {
  // Windows: права по умолчанию
}
console.log(`Закрытый ключ записан в файл ${file} — перенесите его содержимое в хранилище секретов и удалите файл.`);
console.log(name === 'license' ? 'Куда: переменная LICENSE_SIGNING_KEY у сайта (Render → Environment).' : 'Куда: секрет RELEASE_SIGNING_KEY в GitHub (Settings → Secrets → Actions).');
console.log('\nОткрытый ключ (его можно показывать и хранить в репозитории):\n');
console.log(publicKey.export({ type: 'spki', format: 'pem' }).toString());
