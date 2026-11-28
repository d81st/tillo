import type { Db } from './db.js';
import { HallError } from './errors.js';

/**
 * Список игр на экране компьютера: гость запускает игру в один клик. Касса ведёт справочник, компьютеры получают
 * его в своём состоянии (каждый — игры своей зоны) и сами проверяют, что установлено: чего нет на этом ПК, гость не видит.
 * Как запускать:
 *   steam — launch: номер игры в Steam (730 — CS2); запуск через Steam, обложка — из библиотеки Steam;
 *   epic  — launch: внутреннее имя игры в Epic Games (из её файла установки); запуск через Epic Games Launcher;
 *   exe   — launch: полный путь к программе, args — параметры запуска.
 * Компьютеры сами находят установленное в Steam и Epic — касса показывает найденное, добавить можно в один клик.
 */

export type GameKind = 'steam' | 'epic' | 'exe';

export interface Game {
  id: number;
  name: string;
  category: string;
  kind: GameKind;
  launch: string;
  args: string;
  /** Зоны, где игра видна; пусто — во всех */
  zones: string[];
}

export interface GameInput {
  name: string;
  category?: string;
  kind: GameKind;
  launch: string;
  args?: string;
  zones?: string[];
}

interface GameRow {
  [k: string]: unknown;
  id: number;
  name: string;
  category: string;
  kind: string;
  launch: string;
  args: string;
  zones: string;
}

export class Games {
  constructor(private readonly db: Db) {}

  list(): Game[] {
    return this.db.all<GameRow>('SELECT * FROM games WHERE removed_at IS NULL ORDER BY category, name COLLATE NOCASE, id').map(toGame);
  }

  /** Игры для компьютера этой зоны */
  forZone(zone: string): Game[] {
    return this.list().filter((g) => g.zones.length === 0 || g.zones.includes(zone));
  }

  add(i: GameInput): Game {
    const g = clean(i);
    if (this.db.get('SELECT id FROM games WHERE kind = ? AND launch = ? AND removed_at IS NULL', g.kind, g.launch))
      throw new HallError('DUPLICATE', 'Эта игра уже в списке');
    const { id } = this.db.run('INSERT INTO games (name, category, kind, launch, args, zones) VALUES (?, ?, ?, ?, ?, ?)', g.name, g.category, g.kind, g.launch, g.args, g.zones.join('\n'));
    return this.get(id);
  }

  update(id: number, i: GameInput): Game {
    this.get(id);
    const g = clean(i);
    if (this.db.get('SELECT id FROM games WHERE kind = ? AND launch = ? AND removed_at IS NULL AND id <> ?', g.kind, g.launch, id))
      throw new HallError('DUPLICATE', 'Эта игра уже в списке');
    this.db.run('UPDATE games SET name = ?, category = ?, kind = ?, launch = ?, args = ?, zones = ? WHERE id = ?', g.name, g.category, g.kind, g.launch, g.args, g.zones.join('\n'), id);
    return this.get(id);
  }

  remove(id: number, now: number): void {
    this.get(id);
    this.db.run('UPDATE games SET removed_at = ? WHERE id = ?', now, id);
  }

  get(id: number): Game {
    const r = this.db.get<GameRow>('SELECT * FROM games WHERE id = ? AND removed_at IS NULL', id);
    if (!r) throw new HallError('NOT_FOUND', 'Игра не найдена');
    return toGame(r);
  }
}

function toGame(r: GameRow): Game {
  return { id: r.id, name: r.name, category: r.category, kind: r.kind as GameKind, launch: r.launch, args: r.args, zones: r.zones ? r.zones.split('\n') : [] };
}

function clean(i: GameInput): Required<GameInput> {
  const name = i.name.trim();
  const launch = i.launch.trim();
  if (!name) throw new HallError('VALIDATION', 'Название игры');
  if (i.kind === 'steam' && !/^\d{1,10}$/.test(launch)) throw new HallError('VALIDATION', 'Для Steam — номер игры (например, 730 для CS2)');
  if (i.kind === 'epic' && !/^[\w.-]{1,100}$/.test(launch)) throw new HallError('VALIDATION', 'Для Epic — имя игры из её файла установки');
  if (i.kind === 'exe' && !/^[a-zA-Z]:\\/.test(launch)) throw new HallError('VALIDATION', 'Полный путь к программе: C:\\Games\\…\\game.exe');
  return {
    name: name.slice(0, 80),
    category: (i.category ?? '').trim().slice(0, 40),
    kind: i.kind,
    launch: launch.slice(0, 260),
    args: (i.args ?? '').trim().slice(0, 260),
    zones: [...new Set((i.zones ?? []).map((z) => z.trim()).filter(Boolean))],
  };
}
