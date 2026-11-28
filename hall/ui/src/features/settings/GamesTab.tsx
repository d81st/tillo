import { useCallback, useEffect, useState } from 'react';
import { get, post, put } from '../../shared/api';
import { zoneName } from '../../shared/format';
import { useHall, zonesOf } from '../../shared/hall';
import { Button, Card, Chip, Confirm, Empty, Field, Input, Note, Panel, Segmented, useAction, useToast } from '../../shared/ui';

/**
 * Список игр на экране компьютера: гость запускает игру в один клик. Компьютер показывает только то, что на нём
 * установлено; игры из Steam и Epic компьютеры находят сами — их можно добавить в список одной кнопкой.
 */

type Kind = 'steam' | 'epic' | 'exe';

interface Game {
  id: number;
  name: string;
  category: string;
  kind: Kind;
  launch: string;
  args: string;
  zones: string[];
  installedOn: number;
}

interface Found {
  kind: Kind;
  launch: string;
  name: string;
  args: string;
  pcs: number;
}

interface GamesView {
  games: Game[];
  reported: number;
  found: Found[];
}

const KIND: Record<Kind, string> = { steam: 'Steam', epic: 'Epic Games', exe: 'Программа' };

export function GamesTab() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [view, setView] = useState<GamesView | null>(null);
  const [editing, setEditing] = useState<Game | 'new' | null>(null);
  const [removing, setRemoving] = useState<Game | null>(null);

  const load = useCallback(() => get<GamesView>('/games').then(setView).catch(() => setView(null)), []);
  useEffect(() => {
    void load();
  }, [load]);

  const add = (f: Found) =>
    run(async () => {
      await post('/games', { name: f.name, kind: f.kind, launch: f.launch, args: f.args });
      toast.ok(`«${f.name}» — в списке игр`);
      await load();
    });

  const remove = (g: Game) =>
    run(async () => {
      await post(`/games/${g.id}/remove`);
      setRemoving(null);
      toast.ok(`«${g.name}» убрана из списка`);
      await load();
    });

  if (!view) return null;
  const where = (g: Game) => (view.reported === 0 ? 'компьютеры ещё не сообщили' : `установлена на ${g.installedOn} из ${view.reported} ПК`);

  return (
    <>
      <Note>
        С началом сессии на компьютере открывается окно «Игры»: гость запускает игру одним нажатием. Компьютер показывает только то, что на нём установлено.
      </Note>
      <Card
        title="Игры"
        action={
          <Button variant="primary" size="sm" onClick={() => setEditing('new')}>
            Добавить
          </Button>
        }
      >
        {view.games.length === 0 ? (
          <Empty title="Игр в списке пока нет" text="Добавьте игры вручную или из найденных на компьютерах ниже." />
        ) : (
          <ul className="divide-y divide-border">
            {view.games.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="truncate text-sm font-bold">
                    {g.name}
                    {g.category && <span className="ml-2 text-[12px] font-medium text-muted">{g.category}</span>}
                  </div>
                  <div className="truncate text-[12px] text-muted">
                    {KIND[g.kind]} · {g.launch} · {g.zones.length ? g.zones.map(zoneName).join(', ') : 'все зоны'} · {where(g)}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => setEditing(g)}>
                    Изменить
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(g)}>
                    Убрать
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <AppsControl />

      <LaunchStats />

      <Card title="Найдено на компьютерах">
        {view.found.length === 0 ? (
          <Empty
            title={view.reported === 0 ? 'Компьютеры ещё не сообщили' : 'Нового не найдено'}
            text="Компьютеры сами находят игры, установленные через Steam и Epic Games, и присылают их сюда после подключения."
          />
        ) : (
          <ul className="divide-y divide-border">
            {view.found.map((f) => (
              <li key={`${f.kind}:${f.launch}`} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{f.name}</div>
                  <div className="text-[12px] text-muted">
                    {KIND[f.kind]} · на {f.pcs} ПК
                  </div>
                </div>
                <Button size="sm" busy={busy} onClick={() => void add(f)}>
                  В список
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editing && <GamePanel game={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => void load()} />}
      {removing && (
        <Confirm
          title={`Убрать «${removing.name}» из списка?`}
          text="Гости больше не увидят её в окне «Игры». С компьютеров игра не удаляется."
          confirmLabel="Убрать"
          danger
          busy={busy}
          onConfirm={() => void remove(removing)}
          onCancel={() => setRemoving(null)}
        />
      )}
    </>
  );
}

function GamePanel({ game, onClose, onSaved }: { game: Game | null; onClose: () => void; onSaved: () => void }) {
  const { data } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const allZones = zonesOf(data?.pcs ?? []);
  const [name, setName] = useState(game?.name ?? '');
  const [category, setCategory] = useState(game?.category ?? '');
  const [kind, setKind] = useState<Kind>(game?.kind ?? 'steam');
  const [launch, setLaunch] = useState(game?.launch ?? '');
  const [args, setArgs] = useState(game?.args ?? '');
  const [zones, setZones] = useState<string[]>(game?.zones ?? []);

  const ok = !!name.trim() && (kind === 'steam' ? /^\d+$/.test(launch.trim()) : kind === 'exe' ? /^[a-zA-Z]:\\/.test(launch.trim()) : !!launch.trim());
  const toggleZone = (z: string) => setZones((cur) => (cur.includes(z) ? cur.filter((x) => x !== z) : [...cur, z]));

  const save = () =>
    run(async () => {
      const body = { name, category, kind, launch, args: kind === 'exe' ? args : '', zones };
      if (game) await put(`/games/${game.id}`, body);
      else await post('/games', body);
      toast.ok('Игра сохранена — компьютеры получили список');
      onSaved();
      onClose();
    });

  return (
    <Panel
      title={game ? game.name : 'Новая игра'}
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={!ok} busy={busy} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label="Название">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Counter-Strike 2" autoFocus={!game} />
        </Field>
        <Field label="Жанр" hint="Необязательно: по нему игры сгруппированы на экране гостя">
          <Input value={category} onChange={(e) => setCategory(e.target.value)} maxLength={40} placeholder="Шутеры" />
        </Field>
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'steam' as const, label: 'Steam' },
            { value: 'epic' as const, label: 'Epic Games' },
            { value: 'exe' as const, label: 'Программа' },
          ]}
        />
        {kind === 'steam' && (
          <Field label="Номер игры в Steam" hint="Число из адреса страницы игры в магазине Steam: store.steampowered.com/app/730 → 730">
            <Input value={launch} onChange={(e) => setLaunch(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="730" />
          </Field>
        )}
        {kind === 'epic' && (
          <Field label="Имя игры в Epic Games" hint="Проще добавить из «Найдено на компьютерах» — компьютеры находят его сами">
            <Input value={launch} onChange={(e) => setLaunch(e.target.value)} maxLength={100} placeholder="Fortnite" />
          </Field>
        )}
        {kind === 'exe' && (
          <>
            <Field label="Путь к программе на компьютерах" hint="Одинаковый на всех ПК, где установлена игра">
              <Input value={launch} onChange={(e) => setLaunch(e.target.value)} maxLength={260} placeholder="C:\Games\Minecraft\Minecraft.exe" />
            </Field>
            <Field label="Параметры запуска" hint="Необязательно">
              <Input value={args} onChange={(e) => setArgs(e.target.value)} maxLength={260} />
            </Field>
          </>
        )}
        {allZones.length > 1 && (
          <Field label="Где видна" hint="Ничего не выбрано — во всех зонах">
            <div className="flex flex-wrap gap-2">
              {allZones.map((z) => (
                <Chip key={z} active={zones.includes(z)} onClick={() => toggleZone(z)}>
                  {zoneName(z)}
                </Chip>
              ))}
            </div>
          </Field>
        )}
      </div>
    </Panel>
  );
}

interface Stats {
  days: string[];
  games: Array<{ id: number; name: string; total: number; pcs: number; byDay: number[] }>;
}

const WEEKDAY = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** Какие игры запускают из окна «Игры»: за 7 дней — по дням, за 30 — всего и лучший день */
function LaunchStats() {
  const [days, setDays] = useState<7 | 30>(7);
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    void get<Stats>(`/games/stats?days=${days}`)
      .then(setStats)
      .catch(() => setStats(null));
  }, [days]);

  const label = (d: string) => {
    const date = new Date(`${d}T00:00:00Z`);
    return `${WEEKDAY[date.getUTCDay()]} ${date.getUTCDate()}`;
  };

  return (
    <Card
      title="Какие игры запускают"
      action={
        <Segmented
          value={days}
          onChange={setDays}
          options={[
            { value: 7 as const, label: '7 дней' },
            { value: 30 as const, label: '30 дней' },
          ]}
        />
      }
    >
      {!stats || stats.games.length === 0 ? (
        <Empty title="Запусков пока нет" text="Здесь видно, сколько раз гости запускали каждую игру из окна «Игры» — по дням." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[12px] text-muted">
                <th className="px-4 py-2 font-medium">Игра</th>
                <th className="px-2 py-2 text-right font-medium">Всего</th>
                <th className="px-2 py-2 text-right font-medium">ПК</th>
                {days === 7 ? (
                  stats.days.map((d) => (
                    <th key={d} className="px-2 py-2 text-right font-medium whitespace-nowrap">
                      {label(d)}
                    </th>
                  ))
                ) : (
                  <th className="px-4 py-2 text-right font-medium">Лучший день</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {stats.games.map((g) => {
                const best = Math.max(...g.byDay);
                return (
                  <tr key={g.id}>
                    <td className="max-w-56 truncate px-4 py-2 font-semibold">{g.name}</td>
                    <td className="num px-2 py-2 text-right font-bold">{g.total}</td>
                    <td className="num px-2 py-2 text-right text-muted">{g.pcs}</td>
                    {days === 7 ? (
                      g.byDay.map((n, i) => (
                        <td key={stats.days[i]} className={`num px-2 py-2 text-right ${n === 0 ? 'text-faint' : ''}`}>
                          {n}
                        </td>
                      ))
                    ) : (
                      <td className="num px-4 py-2 text-right text-muted whitespace-nowrap">
                        {best} · {label(stats.days[g.byDay.indexOf(best)])}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

interface AppsView {
  allowOnly: boolean;
  allowedApps: string[];
  blocked: Array<{ name: string; path: string; pcs: number; count: number; at: number }>;
}

/** Папка программы: разрешаем её целиком — игры и программы запускают свои вспомогательные файлы оттуда же */
const folderOf = (path: string) => path.replace(/\\[^\\]+$/, '');

/**
 * Запуск только из списка: гость запускает игры из списка, их лаунчеры (Steam, Epic) и разрешённые программы;
 * остальное компьютер закрывает сразу. Что пытались запустить, видно здесь — разрешить можно одной кнопкой
 */
function AppsControl() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [view, setView] = useState<AppsView | null>(null);
  const [path, setPath] = useState('');
  const load = useCallback(() => get<AppsView>('/apps-control').then(setView).catch(() => setView(null)), []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = (patch: { allowOnly?: boolean; allowedApps?: string[] }, done: string) =>
    run(async () => {
      setView(await put<AppsView>('/apps-control', patch));
      toast.ok(done);
    });

  if (!view) return null;
  const okPath = /^[a-zA-Z]:\\/.test(path.trim());
  return (
    <Card title="Запуск только из списка">
      <div className="space-y-3 p-4">
        <Segmented
          value={view.allowOnly ? 'on' : 'off'}
          onChange={(v) =>
            void (busy ? undefined : save({ allowOnly: v === 'on' }, v === 'on' ? 'Гости запускают только игры из списка и разрешённые программы' : 'Гости запускают что угодно'))
          }
          options={[
            { value: 'off', label: 'Выключено' },
            { value: 'on', label: 'Включено' },
          ]}
        />
        <Note tone={view.allowOnly ? 'in' : 'muted'}>
          {view.allowOnly
            ? 'Гость запускает игры из списка, Steam и Epic Games и программы ниже. Остальное компьютер закрывает сразу и пишет гостю, что программа в клубе не разрешена.'
            : 'Включите, чтобы гости не запускали свои программы и игры с флешки или из загрузок. Сначала добавьте нужное: браузер, Discord и другие лаунчеры.'}
        </Note>

        <div className="space-y-1.5">
          <div className="text-[13px] font-semibold text-muted">Разрешённые программы</div>
          {view.allowedApps.length === 0 ? (
            <div className="text-[13px] text-muted">Пока только игры из списка и их лаунчеры.</div>
          ) : (
            <ul className="divide-y divide-border rounded-[12px] border border-border">
              {view.allowedApps.map((a) => (
                <li key={a} className="flex items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{a}</span>
                  <Button size="sm" variant="ghost" busy={busy} onClick={() => void save({ allowedApps: view.allowedApps.filter((x) => x !== a) }, 'Программа убрана из разрешённых')}>
                    Убрать
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input value={path} onChange={(e) => setPath(e.target.value)} maxLength={260} placeholder="C:\Program Files\Google\Chrome\Application" />
            <Button
              disabled={!okPath}
              busy={busy}
              onClick={() =>
                void save({ allowedApps: [...view.allowedApps, path.trim()] }, 'Программа разрешена — компьютеры получили список').then(() => setPath(''))
              }
            >
              Разрешить
            </Button>
          </div>
          <div className="text-[12px] text-muted">Путь к программе или к её папке — одинаковый на всех компьютерах. Папка разрешает всё внутри неё.</div>
        </div>

        {view.blocked.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[13px] font-semibold text-muted">Закрыто недавно</div>
            <ul className="divide-y divide-border rounded-[12px] border border-border">
              {view.blocked.map((b) => (
                <li key={b.path} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{b.name}</div>
                    <div className="truncate text-[12px] text-muted">
                      {b.path} · {b.count} раз на {b.pcs} ПК
                    </div>
                  </div>
                  <Button size="sm" busy={busy} onClick={() => void save({ allowedApps: [...view.allowedApps, folderOf(b.path)] }, `«${b.name}» разрешена`)}>
                    Разрешить
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
