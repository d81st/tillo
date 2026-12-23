/** Железо и показания игрового компьютера — словами. Без экрана: правила проверяет apps/hall/src/hardware.words.test.ts */

export interface Hardware {
  cpu: string;
  gpu: string;
  ramMb: number;
  disks: Array<{ name: string; gb: number }>;
}

export interface Sensors {
  gpu: number | null;
  disk: number | null;
  volumes: Array<{ name: string; freeGb: number; gb: number }>;
}

/** Касса присылает железо всех компьютеров одним списком */
export interface PcHardware {
  pcId: number;
  hardware: Hardware | null;
  at: number | null;
  was: Hardware | null;
}

/** С этих градусов видеокарты сбрасывают частоту, а диски — скорость: игра уже тормозит */
export const HOT_GPU = 87;
export const HOT_DISK = 70;

export interface Heat {
  what: 'видеокарта' | 'диск';
  celsius: number;
}

export function heatOf(s: Sensors | null | undefined): Heat | null {
  if (s?.gpu != null && s.gpu >= HOT_GPU) return { what: 'видеокарта', celsius: s.gpu };
  if (s?.disk != null && s.disk >= HOT_DISK) return { what: 'диск', celsius: s.disk };
  return null;
}

/** Диск почти полон: обновление игры уже не поместится. Маленькие служебные разделы не в счёт */
export const fullVolumes = (s: Sensors | null | undefined) => (s?.volumes ?? []).filter((v) => v.gb >= 60 && v.freeGb < 20);

const short = (s: string) =>
  s
    .replace(/\((R|TM|C)\)/gi, '')
    .replace(/\b(NVIDIA|AMD|Intel|CPU|Processor)\b/g, '')
    .replace(/\s+@.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

export const ram = (mb: number) => `${Math.round((mb / 1024) * 10) / 10} ГБ`.replace('.', ',');
const disk = (d: Hardware['disks'][number]) => `${d.name}${d.gb ? `, ${d.gb} ГБ` : ''}`;

export function hardwareLine(h: Hardware): string {
  return [short(h.cpu), short(h.gpu), h.ramMb ? `${ram(h.ramMb)} памяти` : '', ...h.disks.map(disk)].filter(Boolean).join(' · ');
}

/** Что именно сменилось: «Память: 16 ГБ → 8 ГБ» */
export function hardwareChange(was: Hardware, now: Hardware): string[] {
  const out: string[] = [];
  if (was.cpu && was.cpu !== now.cpu) out.push(`Процессор: ${short(was.cpu)} → ${short(now.cpu)}`);
  if (was.gpu && was.gpu !== now.gpu) out.push(`Видеокарта: ${short(was.gpu)} → ${short(now.gpu)}`);
  if (was.ramMb && was.ramMb !== now.ramMb) out.push(`Память: ${ram(was.ramMb)} → ${ram(now.ramMb)}`);
  // Одинаковых дисков может быть два: пропал один — это тоже замена
  const rest = now.disks.map(disk);
  const gone = was.disks.length ? was.disks.map(disk).filter((d) => (rest.includes(d) ? (rest.splice(rest.indexOf(d), 1), false) : true)) : (rest.splice(0), []);
  if (gone.length) out.push(`Нет диска: ${gone.join('; ')}`);
  if (rest.length) out.push(`Новый диск: ${rest.join('; ')}`);
  return out;
}
