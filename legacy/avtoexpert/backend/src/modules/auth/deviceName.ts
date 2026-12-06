/**
 * Понятное название устройства по строке User-Agent браузера: «Chrome, Windows»,
 * «Safari, iPhone». Только для списка устройств: строку подделать легко, поэтому
 * для проверок она не используется.
 */
export interface DeviceInfo {
  browser: string;
  os: string;
  mobile: boolean;
}

const BROWSERS: [RegExp, string][] = [
  [/YaBrowser\//, 'Яндекс Браузер'],
  [/Edg(A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

const pick = (ua: string, list: [RegExp, string][]) =>
  list.find(([re]) => re.test(ua))?.[1] ?? 'неизвестно';

export function describeDevice(
  userAgent: string | null | undefined,
): DeviceInfo {
  const ua = userAgent ?? '';
  return {
    browser: pick(ua, BROWSERS),
    os: pick(ua, SYSTEMS),
    mobile: /Mobi|Android|iPhone|iPad/.test(ua),
  };
}
