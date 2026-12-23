import type { Db, Row as DbRow } from './db.js';
import type { Hardware } from './protocol.js';

/**
 * Железо игровых компьютеров. Программа ПК называет его при каждом подключении; касса помнит последнее известное и замечает разницу:
 * была память 16 ГБ — стало 8, видеокарту подменили. Прежнее хранится рядом, пока администратор не скажет «проверено».
 */
export interface PcHardware {
  pcId: number;
  /** Программа ещё не прислала (старая версия или компьютер не подключался) — null */
  hardware: Hardware | null;
  at: number | null;
  /** Что было до замены; null — замен, о которых администратор не знает, нет */
  was: Hardware | null;
}

interface Row extends DbRow {
  id: number;
  hardware: string | null;
  hardware_at: number | null;
  hardware_was: string | null;
}

const order = (a: Hardware['disks'][number], b: Hardware['disks'][number]) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.gb - b.gb);

/** Чего программа на этот раз не узнала (драйвер видеокарты обновляется, диск ещё не отозвался) — то осталось прежним */
export function known(next: Hardware, was: Hardware | null): Hardware {
  return {
    cpu: next.cpu || was?.cpu || '',
    gpu: next.gpu || was?.gpu || '',
    ramMb: next.ramMb || was?.ramMb || 0,
    disks: next.disks.length ? [...next.disks].map(({ name, gb }) => ({ name, gb })).sort(order) : (was?.disks ?? []),
  };
}

/** Замена — только там, где известно и прежнее, и новое: впервые узнали видеокарту — это не подмена */
export function replaced(was: Hardware, now: Hardware): boolean {
  return (
    (was.cpu !== '' && was.cpu !== now.cpu) ||
    (was.gpu !== '' && was.gpu !== now.gpu) ||
    (was.ramMb !== 0 && was.ramMb !== now.ramMb) ||
    (was.disks.length > 0 && JSON.stringify(was.disks) !== JSON.stringify(now.disks))
  );
}

const parse = (s: string | null): Hardware | null => (s === null ? null : (JSON.parse(s) as Hardware));

export class HardwareLog {
  constructor(private readonly db: Db) {}

  /** Компьютер назвал своё железо. Возвращает замену, если она есть, — для журнала */
  note(pcId: number, told: Hardware, at: number): { was: Hardware; now: Hardware } | null {
    const row = this.db.get<Row>('SELECT id, hardware, hardware_at, hardware_was FROM pcs WHERE id = ? AND removed_at IS NULL', pcId);
    if (!row) return null;
    const was = parse(row.hardware);
    const now = known(told, was);
    if (was && JSON.stringify(was) === JSON.stringify(now)) return null;
    const change = was && replaced(was, now) ? { was, now } : null;
    // Вернули на место то, что было до замены, — проверять больше нечего
    const before = parse(row.hardware_was) ?? (change ? was : null);
    const open = before && replaced(before, now) ? before : null;
    this.db.run('UPDATE pcs SET hardware = ?, hardware_at = ?, hardware_was = ? WHERE id = ?', JSON.stringify(now), at, open && JSON.stringify(open), pcId);
    return change;
  }

  list(): PcHardware[] {
    return this.db
      .all<Row>('SELECT id, hardware, hardware_at, hardware_was FROM pcs WHERE removed_at IS NULL ORDER BY sort, id')
      .map((r) => ({ pcId: r.id, hardware: parse(r.hardware), at: r.hardware_at, was: parse(r.hardware_was) }));
  }

  /** Администратор проверил замену. false — проверять было нечего */
  checked(pcId: number): boolean {
    return this.db.run('UPDATE pcs SET hardware_was = NULL WHERE id = ? AND hardware_was IS NOT NULL', pcId).changes > 0;
  }
}
