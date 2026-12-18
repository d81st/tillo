import { createEffect, createSignal, For, Match, on, onMount, Show, Switch } from 'solid-js';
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
  const [view, setView] = createSignal<GamesView | null>(null);
  const [editing, setEditing] = createSignal<Game | 'new' | null>(null);
  const [removing, setRemoving] = createSignal<Game | null>(null);

  const load = () => get<GamesView>('/games').then(setView).catch(() => setView(null));
  onMount(() => void load());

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

  return (
    <Show when={view()}>
      {(v) => {
        const where = (g: Game) => (v().reported === 0 ? 'компьютеры ещё не сообщили' : `установлена на ${g.installedOn} из ${v().reported} ПК`);
        return (
          <>
            <Note>С началом сессии на компьютере открывается окно «Игры»: гость запускает игру одним нажатием. Компьютер показывает только то, что на нём установлено.</Note>
            <Card
              title="Игры"
              action={
                <Button variant="primary" size="sm" onClick={() => setEditing('new')}>
                  Добавить
                </Button>
              }
            >
              <Show when={v().games.length > 0} fallback={<Empty title="Игр в списке пока нет" text="Добавьте игры вручную или из найденных на компьютерах ниже." />}>
                <ul class="divide-y divide-border">
                  <For each={v().games}>
                    {(g) => (
                      <li class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                        <div class="min-w-0 flex-1 basis-56">
                          <div class="truncate text-sm font-bold">
                            {g.name}
                            <Show when={g.category}>
                              <span class="ml-2 text-[12px] font-medium text-muted">{g.category}</span>
                            </Show>
                          </div>
                          <div class="truncate text-[12px] text-muted">
                            {KIND[g.kind]} · {g.launch} · {g.zones.length ? g.zones.map(zoneName).join(', ') : 'все зоны'} · {where(g)}
                          </div>
                        </div>
                        <div class="flex gap-1.5">
                          <Button size="sm" onClick={() => setEditing(g)}>
                            Изменить
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setRemoving(g)}>
                            Убрать
                          </Button>
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Card>

            <AppsControl />

            <LaunchStats />

            <Card title="Найдено на компьютерах">
              <Show
                when={v().found.length > 0}
                fallback={<Empty title={v().reported === 0 ? 'Компьютеры ещё не сообщили' : 'Нового не найдено'} text="Компьютеры сами находят игры, установленные через Steam и Epic Games, и присылают их сюда после подключения." />}
              >
                <ul class="divide-y divide-border">
                  <For each={v().found}>
                    {(f) => (
                      <li class="flex items-center gap-3 px-4 py-3">
                        <div class="min-w-0 flex-1">
                          <div class="truncate text-sm font-bold">{f.name}</div>
                          <div class="text-[12px] text-muted">
                            {KIND[f.kind]} · на {f.pcs} ПК
                          </div>
                        </div>
                        <Button size="sm" busy={busy()} onClick={() => void add(f)}>
                          В список
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Card>

            <Show when={editing()} keyed>
              {(e) => <GamePanel game={e === 'new' ? null : e} onClose={() => setEditing(null)} onSaved={() => void load()} />}
            </Show>
            <Show when={removing()} keyed>
              {(g) => (
                <Confirm
                  title={`Убрать «${g.name}» из списка?`}
                  text="Гости больше не увидят её в окне «Игры». С компьютеров игра не удаляется."
                  confirmLabel="Убрать"
                  danger
                  busy={busy()}
                  onConfirm={() => void remove(g)}
                  onCancel={() => setRemoving(null)}
                />
              )}
            </Show>
          </>
        );
      }}
    </Show>
  );
}

function GamePanel(props: { game: Game | null; onClose: () => void; onSaved: () => void }) {
  const { data } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const game = props.game;
  const allZones = () => zonesOf(data()?.pcs ?? []);
  const [name, setName] = createSignal(game?.name ?? '');
  const [category, setCategory] = createSignal(game?.category ?? '');
  const [kind, setKind] = createSignal<Kind>(game?.kind ?? 'steam');
  const [launch, setLaunch] = createSignal(game?.launch ?? '');
  const [args, setArgs] = createSignal(game?.args ?? '');
  const [zones, setZones] = createSignal<string[]>(game?.zones ?? []);

  const ok = () => {
    const l = launch().trim();
    return !!name().trim() && (kind() === 'steam' ? /^\d+$/.test(l) : kind() === 'exe' ? /^[a-zA-Z]:\\/.test(l) : !!l);
  };
  const toggleZone = (z: string) => setZones((cur) => (cur.includes(z) ? cur.filter((x) => x !== z) : [...cur, z]));

  const save = () =>
    run(async () => {
      const body = { name: name(), category: category(), kind: kind(), launch: launch(), args: kind() === 'exe' ? args() : '', zones: zones() };
      if (game) await put(`/games/${game.id}`, body);
      else await post('/games', body);
      toast.ok('Игра сохранена — компьютеры получили список');
      props.onSaved();
      props.onClose();
    });

  return (
    <Panel
      title={game ? game.name : 'Новая игра'}
      onClose={props.onClose}
      footer={
        <Button variant="primary" size="lg" class="w-full" disabled={!ok()} busy={busy()} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div class="space-y-4">
        <Field label="Название">
          <Input value={name()} onValue={setName} maxLength={80} placeholder="Counter-Strike 2" autofocus={!game} />
        </Field>
        <Field label="Жанр" hint="Необязательно: по нему игры сгруппированы на экране гостя">
          <Input value={category()} onValue={setCategory} maxLength={40} placeholder="Шутеры" />
        </Field>
        <Segmented
          value={kind()}
          onChange={setKind}
          options={[
            { value: 'steam' as const, label: 'Steam' },
            { value: 'epic' as const, label: 'Epic Games' },
            { value: 'exe' as const, label: 'Программа' },
          ]}
        />
        <Switch>
          <Match when={kind() === 'steam'}>
            <Field label="Номер игры в Steam" hint="Число из адреса страницы игры в магазине Steam: store.steampowered.com/app/730 → 730">
              <Input value={launch()} onValue={(v) => setLaunch(v.replace(/\D/g, ''))} inputMode="numeric" placeholder="730" />
            </Field>
          </Match>
          <Match when={kind() === 'epic'}>
            <Field label="Имя игры в Epic Games" hint="Проще добавить из «Найдено на компьютерах» — компьютеры находят его сами">
              <Input value={launch()} onValue={setLaunch} maxLength={100} placeholder="Fortnite" />
            </Field>
          </Match>
          <Match when={kind() === 'exe'}>
            <Field label="Путь к программе на компьютерах" hint="Одинаковый на всех ПК, где установлена игра">
              <Input value={launch()} onValue={setLaunch} maxLength={260} placeholder="C:\Games\Minecraft\Minecraft.exe" />
            </Field>
            <Field label="Параметры запуска" hint="Необязательно">
              <Input value={args()} onValue={setArgs} maxLength={260} />
            </Field>
          </Match>
        </Switch>
        <Show when={allZones().length > 1}>
          <Field label="Где видна" hint="Ничего не выбрано — во всех зонах">
            <div class="flex flex-wrap gap-2">
              <For each={allZones()}>
                {(z) => (
                  <Chip active={zones().includes(z)} onClick={() => toggleZone(z)}>
                    {zoneName(z)}
                  </Chip>
                )}
              </For>
            </div>
          </Field>
        </Show>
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
  const [days, setDays] = createSignal<7 | 30>(7);
  const [stats, setStats] = createSignal<Stats | null>(null);
  createEffect(
    on(days, (d) => {
      void get<Stats>(`/games/stats?days=${d}`)
        .then(setStats)
        .catch(() => setStats(null));
    }),
  );

  const label = (d: string) => {
    const date = new Date(`${d}T00:00:00Z`);
    return `${WEEKDAY[date.getUTCDay()]} ${date.getUTCDate()}`;
  };
  const filled = () => {
    const s = stats();
    return s && s.games.length > 0 ? s : null;
  };

  return (
    <Card
      title="Какие игры запускают"
      action={
        <Segmented
          value={days()}
          onChange={setDays}
          options={[
            { value: 7 as const, label: '7 дней' },
            { value: 30 as const, label: '30 дней' },
          ]}
        />
      }
    >
      <Show when={filled()} fallback={<Empty title="Запусков пока нет" text="Здесь видно, сколько раз гости запускали каждую игру из окна «Игры» — по дням." />}>
        {(s) => (
          <div class="overflow-x-auto">
            <table class="w-full text-sm">
              <thead>
                <tr class="text-left text-[12px] text-muted">
                  <th class="px-4 py-2 font-medium">Игра</th>
                  <th class="px-2 py-2 text-right font-medium">Всего</th>
                  <th class="px-2 py-2 text-right font-medium">ПК</th>
                  <Show when={days() === 7} fallback={<th class="px-4 py-2 text-right font-medium">Лучший день</th>}>
                    <For each={s().days}>{(d) => <th class="px-2 py-2 text-right font-medium whitespace-nowrap">{label(d)}</th>}</For>
                  </Show>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                <For each={s().games}>
                  {(g) => {
                    const best = Math.max(...g.byDay);
                    return (
                      <tr>
                        <td class="max-w-56 truncate px-4 py-2 font-semibold">{g.name}</td>
                        <td class="num px-2 py-2 text-right font-bold">{g.total}</td>
                        <td class="num px-2 py-2 text-right text-muted">{g.pcs}</td>
                        <Show
                          when={days() === 7}
                          fallback={
                            <td class="num px-4 py-2 text-right text-muted whitespace-nowrap">
                              {best} · {label(s().days[g.byDay.indexOf(best)])}
                            </td>
                          }
                        >
                          <For each={g.byDay}>{(n) => <td class={`num px-2 py-2 text-right ${n === 0 ? 'text-faint' : ''}`}>{n}</td>}</For>
                        </Show>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
        )}
      </Show>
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
  const [view, setView] = createSignal<AppsView | null>(null);
  const [path, setPath] = createSignal('');
  onMount(() => void get<AppsView>('/apps-control').then(setView).catch(() => setView(null)));

  const save = (patch: { allowOnly?: boolean; allowedApps?: string[] }, done: string) =>
    run(async () => {
      setView(await put<AppsView>('/apps-control', patch));
      toast.ok(done);
    });

  const okPath = () => /^[a-zA-Z]:\\/.test(path().trim());
  return (
    <Show when={view()}>
      {(v) => (
        <Card title="Запуск только из списка">
          <div class="space-y-3 p-4">
            <Segmented
              value={v().allowOnly ? 'on' : 'off'}
              onChange={(next) => void (busy() ? undefined : save({ allowOnly: next === 'on' }, next === 'on' ? 'Гости запускают только игры из списка и разрешённые программы' : 'Гости запускают что угодно'))}
              options={[
                { value: 'off', label: 'Выключено' },
                { value: 'on', label: 'Включено' },
              ]}
            />
            <Note tone={v().allowOnly ? 'in' : 'muted'}>
              {v().allowOnly
                ? 'Гость запускает игры из списка, Steam и Epic Games и программы ниже. Остальное компьютер закрывает сразу и пишет гостю, что программа в клубе не разрешена.'
                : 'Включите, чтобы гости не запускали свои программы и игры с флешки или из загрузок. Сначала добавьте нужное: браузер, Discord и другие лаунчеры.'}
            </Note>

            <div class="space-y-1.5">
              <div class="text-[13px] font-semibold text-muted">Разрешённые программы</div>
              <Show when={v().allowedApps.length > 0} fallback={<div class="text-[13px] text-muted">Пока только игры из списка и их лаунчеры.</div>}>
                <ul class="divide-y divide-border rounded-[12px] border border-border">
                  <For each={v().allowedApps}>
                    {(a) => (
                      <li class="flex items-center gap-2 px-3 py-2">
                        <span class="min-w-0 flex-1 truncate text-sm">{a}</span>
                        <Button size="sm" variant="ghost" busy={busy()} onClick={() => void save({ allowedApps: v().allowedApps.filter((x) => x !== a) }, 'Программа убрана из разрешённых')}>
                          Убрать
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <div class="flex gap-2">
                <Input value={path()} onValue={setPath} maxLength={260} placeholder="C:\Program Files\Google\Chrome\Application" />
                <Button disabled={!okPath()} busy={busy()} onClick={() => void save({ allowedApps: [...v().allowedApps, path().trim()] }, 'Программа разрешена — компьютеры получили список').then(() => setPath(''))}>
                  Разрешить
                </Button>
              </div>
              <div class="text-[12px] text-muted">Путь к программе или к её папке — одинаковый на всех компьютерах. Папка разрешает всё внутри неё.</div>
            </div>

            <Show when={v().blocked.length > 0}>
              <div class="space-y-1.5">
                <div class="text-[13px] font-semibold text-muted">Закрыто недавно</div>
                <ul class="divide-y divide-border rounded-[12px] border border-border">
                  <For each={v().blocked}>
                    {(b) => (
                      <li class="flex items-center gap-2 px-3 py-2">
                        <div class="min-w-0 flex-1">
                          <div class="truncate text-sm font-semibold">{b.name}</div>
                          <div class="truncate text-[12px] text-muted">
                            {b.path} · {b.count} раз на {b.pcs} ПК
                          </div>
                        </div>
                        <Button size="sm" busy={busy()} onClick={() => void save({ allowedApps: [...v().allowedApps, folderOf(b.path)] }, `«${b.name}» разрешена`)}>
                          Разрешить
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
          </div>
        </Card>
      )}
    </Show>
  );
}
