import type { Db } from './db.js';

/**
 * История связи зала: когда компьютер пропал, когда вернулся и играл ли в это время гость. По ней видно,
 * у какого компьютера плохой кабель, а когда виноват коммутатор или свет — тогда пропадают сразу многие.
 * Отдельно — когда не работала сама касса: в это время за залом никто не следил.
 */

/** lost — связь пропала сама; power — выключили или перезагрузили из кассы; update — программа ПК обновлялась */
export type BreakKind = 'lost' | 'power' | 'update';

/** Одна запись истории. Компьютеры, пропавшие одновременно, — одной записью */
export interface LinkBreak {
  kind: BreakKind | 'kassa';
  from: number;
  /** Когда вернулся последний из них; null — кто-то до сих пор не на связи */
  to: number | null;
  pcs: string[];
  /** Гости, которые в этот момент играли */
  guests: string[];
  /** Обрыв, а не выключенный компьютер: за ним играли или он быстро вернулся */
  fault: boolean;
}

export interface LinkHistory {
  from: number;
  items: LinkBreak[];
  /** Обрывы по компьютерам — хуже всех первым. Общие обрывы сюда не входят: кабель компьютера в них не виноват */
  worst: Array<{ pc: string; drops: number; withGuest: number; downMs: number }>;
  /** Сколько раз связь терял сразу весь зал или его часть */
  together: number;
}

/** Свободный компьютер вернулся быстрее — это обрыв; дольше — его, скорее всего, просто выключили */
export const OFF_AFTER_MS = 30 * 60_000;
/** Пропали почти одновременно: касса замечает пропажу пингом, поэтому моменты расходятся на секунды */
const TOGETHER_MS = 15_000;
const TOGETHER_PCS = 3;
/** Касса отмечается, что работает, раз в полминуты; перерыв короче полутора минут — обычный перезапуск */
const ALIVE_EVERY_MS = 30_000;
const KASSA_GAP_MS = 90_000;
const KEEP_MS = 180 * 86_400_000;
const LIMIT = 200;

type BreakRow = { id: number; pc_id: number | null; pc_name: string; kind: BreakKind; from_ms: number; to_ms: number | null; playing: number; guest_name: string };

export class Links {
  private stampedAt = 0;

  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly tzOffsetMin: number,
  ) {}

  /** Компьютер пропал. at — последний сигнал от него; guest — кто за ним играет (undefined — никто) */
  lost(pcId: number, at: number, power: boolean, guest?: string): void {
    this.db.run(
      `INSERT INTO link_breaks (pc_id, pc_name, version, kind, from_ms, playing, guest_name)
       SELECT id, name, version, ?, ?, ?, ? FROM pcs WHERE id = ?`,
      power ? 'power' : 'lost', at, guest === undefined ? 0 : 1, guest ?? '', pcId,
    );
  }

  /** Компьютер снова на связи. Вернулся с другой версией программы — это было обновление, а не обрыв */
  back(pcId: number): void {
    this.db.run(
      `UPDATE link_breaks SET to_ms = MAX(from_ms, ?),
         kind = CASE WHEN kind = 'lost' AND version <> '' AND version <> (SELECT version FROM pcs WHERE id = link_breaks.pc_id) THEN 'update' ELSE kind END
       WHERE pc_id = ? AND to_ms IS NULL`,
      this.now(), pcId,
    );
  }

  /**
   * Обрывы за сегодня (по часам клуба) — число на карте зала. Те же, что в истории: свободный компьютер, пропавший надолго, скорее всего
   * просто выключили
   */
  dropsToday(): Map<number, number> {
    const tz = this.tzOffsetMin * 60_000;
    const dayStart = Math.floor((this.now() + tz) / 86_400_000) * 86_400_000 - tz;
    const rows = this.db.all<{ pc_id: number; n: number }>(`SELECT pc_id, COUNT(*) AS n FROM link_breaks WHERE from_ms >= ? AND kind = 'lost' AND pc_id IS NOT NULL AND (playing = 1 OR COALESCE(to_ms, ?) - from_ms < ?) GROUP BY pc_id`, dayStart, this.now(), OFF_AFTER_MS);
    return new Map(rows.map((r) => [r.pc_id, r.n]));
  }

  /** Касса работает: отметка раз в полминуты. По ней после запуска видно, сколько касса стояла */
  alive(): void {
    const now = this.now();
    if (Math.abs(now - this.stampedAt) < ALIVE_EVERY_MS) return;
    this.stampedAt = now;
    this.db.run(`INSERT INTO settings (key, value) VALUES ('aliveAt', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, String(now));
  }

  /** Касса запустилась. restored — поставлена копия базы: отметка в ней старая, перерыв по ней считать нельзя */
  started(restored = false): void {
    const now = this.now();
    const prev = Number(this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'aliveAt'`)?.value ?? 0);
    if (!restored && prev > 0 && now - prev > KASSA_GAP_MS) this.db.run(`INSERT INTO link_breaks (kind, from_ms, to_ms) VALUES ('lost', ?, ?)`, prev, now);
    this.db.run('DELETE FROM link_breaks WHERE to_ms IS NOT NULL AND to_ms < ?', now - KEEP_MS);
    this.stampedAt = 0;
    this.alive();
  }

  history(days: number): LinkHistory {
    const now = this.now();
    const from = now - days * 86_400_000;
    const rows = this.db.all<BreakRow>('SELECT id, pc_id, pc_name, kind, from_ms, to_ms, playing, guest_name FROM link_breaks WHERE from_ms >= ? ORDER BY from_ms, id', from);

    // Одного вида и почти одновременно — одна группа
    const groups: BreakRow[][] = [];
    const open = new Map<BreakKind, BreakRow[]>();
    for (const r of rows) {
      const g = r.pc_id === null ? undefined : open.get(r.kind);
      if (g && r.from_ms - g[0].from_ms <= TOGETHER_MS) g.push(r);
      else {
        const fresh = [r];
        groups.push(fresh);
        if (r.pc_id !== null) open.set(r.kind, fresh);
      }
    }

    const isFault = (r: BreakRow) => r.kind === 'lost' && r.pc_id !== null && (!!r.playing || (r.to_ms ?? now) - r.from_ms < OFF_AFTER_MS);
    const items: LinkBreak[] = [];
    const worst = new Map<number, LinkHistory['worst'][number]>();
    let together = 0;
    for (const g of groups) {
      const many = new Set(g.map((r) => r.pc_id)).size >= TOGETHER_PCS;
      if (many && g.some(isFault)) together++;
      // Два соседа, пропавшие рядом по времени, — ещё не общий обрыв: показываем каждого отдельно
      for (const part of many ? [g] : g.map((r) => [r])) {
        items.push({
          kind: part[0].pc_id === null ? 'kassa' : part[0].kind,
          from: part[0].from_ms,
          to: part.some((r) => r.to_ms === null) ? null : Math.max(...part.map((r) => r.to_ms!)),
          pcs: [...new Set(part.flatMap((r) => (r.pc_id === null ? [] : [r.pc_name])))],
          guests: part.filter((r) => r.playing).map((r) => r.guest_name || 'гость'),
          fault: part.some(isFault),
        });
        if (many) continue;
        for (const r of part.filter(isFault)) {
          const w = worst.get(r.pc_id!) ?? { pc: r.pc_name, drops: 0, withGuest: 0, downMs: 0 };
          worst.set(r.pc_id!, { pc: r.pc_name, drops: w.drops + 1, withGuest: w.withGuest + r.playing, downMs: w.downMs + (r.to_ms ?? now) - r.from_ms });
        }
      }
    }
    return {
      from,
      items: items.reverse().slice(0, LIMIT),
      worst: [...worst.values()].sort((a, b) => b.drops - a.drops || b.downMs - a.downMs),
      together,
    };
  }
}
