/**
 * Список компьютеров из другой программы (GameClass и др.): вставили таблицу — получили строки «название, зона, MAC».
 * Разбор только читает текст; ничего не сохраняет — сохранение делает Hall.importPcs после просмотра.
 */

export interface PcImportRow {
  name: string;
  zone: string;
  /** Сетевой адрес платы для «включить по сети»; пусто — не указан */
  mac: string;
}

export interface PcImportLine extends PcImportRow {
  /** Номер строки в тексте (с единицы) */
  line: number;
  /** Что не так со строкой; пусто — строка годится */
  problem: string;
}

const MAC_RE = /^(?:[0-9a-f]{2}[:-]?){5}[0-9a-f]{2}$/i;
const IP_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const HEADER = new Set(['name', 'имя', 'название', 'компьютер', 'пк', 'pc', 'hostname', 'host', '№', 'номер', 'computer']);

/** «aa-bb-cc-dd-ee-ff» → «AA:BB:CC:DD:EE:FF»; не MAC — пустая строка */
export function normalizeMac(s: string): string {
  const t = s.trim();
  if (!MAC_RE.test(t)) return '';
  const hex = t.replace(/[:-]/g, '').toUpperCase();
  return hex.match(/.{2}/g)!.join(':');
}

/** Одна строка текста → название, зона, MAC. Ячейки — через табуляцию, «;» или «,»; без них — через пробелы */
function parseLine(raw: string): PcImportRow | null {
  const line = raw.trim();
  if (!line) return null;
  const hasSeparator = /[\t;,]/.test(line);
  const cells = (hasSeparator ? line.split(/[\t;,]/) : line.split(/\s+/)).map((c) => c.trim()).filter(Boolean);
  let mac = '';
  const rest: string[] = [];
  for (const c of cells) {
    const m = normalizeMac(c);
    if (m && !mac) mac = m;
    else if (IP_RE.test(c)) continue;
    else rest.push(c);
  }
  if (rest.length === 0) return mac ? { name: '', zone: '', mac } : null;
  let name: string;
  let zone: string;
  if (!hasSeparator && rest.length === 2 && /^\d{1,3}$/.test(rest[1]) && !/^\d/.test(rest[0])) {
    // «ПК 10»: слово и номер — одно название
    name = rest.join(' ');
    zone = '';
  } else if (hasSeparator || rest.length <= 2) {
    name = rest[0];
    zone = rest[1] ?? '';
  } else {
    // «ПК 7 VIP-1»: последнее слово — зона, остальное — название
    name = rest.slice(0, -1).join(' ');
    zone = rest[rest.length - 1];
  }
  if (!mac && HEADER.has(name.toLowerCase())) return null;
  // Одно число — номер компьютера: «7» → «ПК 7»
  if (/^\d{1,3}$/.test(name)) name = `ПК ${name}`;
  return { name, zone, mac };
}

export function parsePcList(text: string): PcImportLine[] {
  const out: PcImportLine[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, i) => {
    const row = parseLine(raw);
    if (!row) return;
    let problem = '';
    if (!row.name) problem = 'Нет названия компьютера';
    else if (row.name.length > 40) problem = 'Название длиннее 40 знаков';
    else if (row.zone.length > 30) problem = 'Зона длиннее 30 знаков';
    else if (seen.has(row.name.toLowerCase())) problem = `«${row.name}» уже есть выше в списке`;
    seen.add(row.name.toLowerCase());
    out.push({ ...row, line: i + 1, problem });
  });
  return out;
}
