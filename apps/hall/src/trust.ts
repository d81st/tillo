import * as tls from 'node:tls';

/**
 * Каким сертификатам касса верит, когда идёт на сайт. Node.js знает только свой вшитый список, а антивирус, который проверяет HTTPS
 * (Касперский, ESET), подставляет свой сертификат и кладёт его в хранилище Windows: браузер на том же компьютере работает, а касса
 * говорила «нет связи с сайтом». Верим и вшитому списку, и системе (учебник, глава 55).
 */
export function trustSystem(): void {
  try {
    tls.setDefaultCACertificates([...tls.getCACertificates('bundled'), ...tls.getCACertificates('system')]);
  } catch (err) {
    console.error('[tls] хранилище сертификатов системы не прочитано, верим только вшитому списку:', (err as Error).message);
  }
}
