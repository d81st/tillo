/** Короткое имя устройства из строки браузера. Сырой заголовок наружу не отдаём */
export function deviceLabel(ua: string | null): string {
  if (!ua) return 'Не записано';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) && !/Chrome\//.test(ua) ? 'Safari' : '';
  const label = [browser, os].filter(Boolean).join(' · ');
  return label || 'Браузер';
}
