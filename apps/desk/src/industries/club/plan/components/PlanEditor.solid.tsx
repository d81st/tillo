/** @jsxImportSource solid-js */
import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, Show } from 'solid-js';
import { createStore, produce, reconcile, unwrap } from 'solid-js/store';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Card } from '../../../../solid/components/ui/parts.solid';
import { Button, Chips, EmptyState, ErrorState, Skeleton, useAction, useConfirm } from '../../../../solid/shared/ui';
import type { FloorPlan, PlanItemKind, PlanRect, RoomType } from '../plan.types';
import type { Station } from '../../stations/stations.types';
import * as stationsApi from '../../stations/stations.api';
import { ITEM_LABELS, planBox } from './plan.shapes';
import { FloorBase, ItemShape, OuterWall, PlanDefs, RoomShape, StationShape } from './PlanShapes.solid';
import { STEP, clamp, extents, fromPlan, newId, snap, stationSize, type Draft, type DraftFloor, type Sel } from './draft';
import PlanInspector from './PlanInspector.solid';
import * as planApi from '../plan.api';

/**
 * Редактор плана зала (как PlanEditor.tsx): этажи, комнаты, двери, касса, барная стойка, лестница и место каждой точки.
 * Всё тянется мышкой по сетке в полметра; сохраняется одной кнопкой.
 *
 * Черновик — хранилище Solid: перетаскивание меняет на месте только координаты одной фигуры, остальной план не трогается
 * (у React каждое движение мыши копировало весь план). План, сохранённый в другом окне, приходит сам (тема plan), пока
 * здесь нет несохранённых правок; новые и переименованные точки — тоже (тема stations). Стрелки двигают выбранный
 * объект, даже если фокус остался на вкладке «План зала» (у React они переключали вкладку).
 */
export default function PlanEditor() {
  const uid = `pe${createUniqueId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const planQ = createLiveQuery({ fetch: () => planApi.loadPlan<FloorPlan>(), topics: ['plan'] });
  const stQ = createLiveQuery({ fetch: () => stationsApi.listStations<Station[]>(), topics: ['stations'] });
  const { run, pending } = useAction();
  const confirm = useConfirm();

  const [state, setState] = createStore<{ draft: Draft | null }>({ draft: null });
  const draft = () => state.draft;
  const [saved, setSaved] = createSignal('');
  const [floorKey, setFloorKey] = createSignal('');
  const [sel, setSel] = createSignal<Sel>(null);
  let svg!: SVGSVGElement;
  let drag: { mode: 'move' | 'resize'; x0: number; y0: number; orig: PlanRect } | null = null;

  const snapshot = () => JSON.stringify(unwrap(state.draft));
  const dirty = createMemo(() => !!state.draft && JSON.stringify(state.draft) !== saved());
  const load = (p: FloorPlan) => {
    const d = fromPlan(structuredClone(unwrap(p)));
    setState('draft', reconcile(d));
    setSaved(JSON.stringify(d));
    return d;
  };
  // Черновик = то, что на сервере: при открытии и когда план сохранили в другом окне (если здесь нет своих правок)
  createEffect(
    on(
      () => (planQ.data() ? JSON.stringify(planQ.data()) : ''),
      (snap) => {
        if (!snap || dirty()) return;
        const d = load(planQ.data()!);
        if (!d.floors.some((f) => f.key === floorKey())) setFloorKey(d.floors[0]?.key ?? '');
      },
    ),
  );

  // Уходят со страницы с несохранённым планом — браузер переспросит
  createEffect(() => {
    if (!dirty()) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    onCleanup(() => window.removeEventListener('beforeunload', warn));
  });

  const stations = () => stQ.data() ?? [];
  const stById = createMemo(() => new Map(stations().map((s) => [s.id, s])));
  const floor = () => draft()?.floors.find((f) => f.key === floorKey()) ?? draft()?.floors[0];

  const edit = (fn: (d: Draft) => void) => {
    if (!state.draft) return;
    setState('draft', produce((d) => fn(d as Draft)));
  };
  /** Ссылка на выбранный объект внутри черновика (для изменения на месте) */
  const target = (d: Draft, s: Sel): (PlanRect & { rot?: number }) | null => {
    if (!s) return null;
    if (s.type === 'st') return d.places[s.id] ?? null;
    const f = d.floors.find((x) => x.key === (floor()?.key ?? ''));
    if (!f) return null;
    return (s.type === 'room' ? f.rooms : f.items).find((x) => x.id === s.id) ?? null;
  };
  const selected = () => (draft() ? target(draft()!, sel()) : null);
  const curFloor = (d: Draft) => d.floors.find((x) => x.key === floor()?.key)!;

  // ---------- Мышь и палец ----------
  const point = (e: PointerEvent) => {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !draft() || !floor()) return;
    const el = e.target as Element;
    const p = point(e);
    if (el.closest('[data-handle]') && selected()) {
      drag = { mode: 'resize', x0: p.x, y0: p.y, orig: { ...unwrap(selected()!) } };
    } else {
      const g = el.closest('[data-st],[data-item],[data-room]');
      if (!g) {
        setSel(null);
        return;
      }
      const s: Sel = g.hasAttribute('data-st')
        ? { type: 'st', id: Number(g.getAttribute('data-st')) }
        : g.hasAttribute('data-item')
          ? { type: 'item', id: g.getAttribute('data-item')! }
          : { type: 'room', id: g.getAttribute('data-room')! };
      setSel(s);
      const o = target(draft()!, s);
      if (!o) return;
      drag = { mode: 'move', x0: p.x, y0: p.y, orig: { x: o.x, y: o.y, w: o.w, h: o.h } };
    }
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: PointerEvent) => {
    const dr = drag;
    const s = sel();
    if (!dr || !s) return;
    const p = point(e);
    const dx = p.x - dr.x0;
    const dy = p.y - dr.y0;
    edit((d) => {
      const o = target(d, s);
      const f = curFloor(d);
      if (!o || !f) return;
      if (dr.mode === 'move') {
        o.x = clamp(snap(dr.orig.x + dx), 0, Math.max(0, f.w - o.w));
        o.y = clamp(snap(dr.orig.y + dy), 0, Math.max(0, f.h - o.h));
      } else {
        const min = s.type === 'room' ? 1 : s.type === 'st' ? 1.5 : 0.4;
        o.w = clamp(snap(dr.orig.w + dx), min, Math.min(s.type === 'st' ? 12 : 80, f.w - o.x));
        o.h = clamp(snap(dr.orig.h + dy), min, Math.min(s.type === 'st' ? 12 : 80, f.h - o.y));
      }
    });
  };
  const onUp = () => {
    drag = null;
  };

  // ---------- Действия ----------
  const addFloor = () => {
    const key = newId('new-');
    edit((d) => {
      d.floors.push({ key, name: d.floors.length ? `Этаж ${d.floors.length + 1}` : 'Зал', hint: '', w: 20, h: 12, rooms: [], items: [] });
    });
    setFloorKey(key);
    setSel(null);
  };
  const removeFloor = async () => {
    const d0 = draft();
    const f0 = floor();
    if (!d0 || !f0) return;
    const onIt = Object.values(d0.places).filter((p) => p.floorKey === f0.key).length;
    const c = await confirm({
      title: `Удалить «${f0.name}»?`,
      message: `Комнаты и предметы этажа удалятся${onIt ? `, а ${onIt} точ. вернутся в список «Не на плане»` : ''}. Сами точки и их сессии не затрагиваются.`,
      confirmText: 'Удалить этаж',
      danger: true,
    });
    if (!c.ok) return;
    const key = f0.key;
    edit((d) => {
      d.floors = d.floors.filter((f) => f.key !== key);
      for (const [id, p] of Object.entries(d.places)) if (p.floorKey === key) delete d.places[Number(id)];
    });
    setFloorKey(draft()!.floors[0]?.key ?? '');
    setSel(null);
  };
  const addThing = (kind: 'room' | PlanItemKind) => {
    const fl = floor();
    if (!fl) return;
    const cx = snap(fl.w / 2);
    const cy = snap(fl.h / 2);
    if (kind === 'room') {
      const id = newId('r');
      const w = Math.min(6, fl.w);
      const h = Math.min(4, fl.h);
      edit((d) => {
        curFloor(d).rooms.push({ id, name: 'Комната', type: 'ps' as RoomType, x: clamp(cx - w / 2, 0, fl.w - w), y: clamp(cy - h / 2, 0, fl.h - h), w, h });
      });
      setSel({ type: 'room', id });
    } else {
      const id = newId('i');
      const [w, h] = ({ door: [1.4, 0.4], desk: [3, 1.2], counter: [1.2, 4], stairs: [3.4, 1.8] } as Record<PlanItemKind, [number, number]>)[kind];
      edit((d) => {
        curFloor(d).items.push({ id, kind, label: kind === 'door' ? '' : ITEM_LABELS[kind], x: clamp(snap(cx - w / 2), 0, fl.w - w), y: clamp(snap(cy - h / 2), 0, fl.h - h), w, h });
      });
      setSel({ type: 'item', id });
    }
  };
  const place = (st: Station) => {
    const fl = floor();
    if (!fl) return;
    const { w, h } = stationSize(st);
    const fw = Math.min(w, fl.w);
    const fh = Math.min(h, fl.h);
    edit((d) => {
      d.places[st.id] = { floorKey: fl.key, x: clamp(snap(fl.w / 2 - fw / 2), 0, fl.w - fw), y: clamp(snap(fl.h / 2 - fh / 2), 0, fl.h - fh), w: fw, h: fh, rot: 0 };
    });
    setSel({ type: 'st', id: st.id });
  };
  /** Расставить все неразмещённые точки рядами; если не влезают — этаж станет длиннее */
  const placeAll = (list: Station[]) => {
    if (!floor()) return;
    const items = list.map((st) => ({ id: st.id, ...stationSize(st) }));
    edit((d) => {
      const f = curFloor(d);
      let x = 1;
      let y = 1;
      let rowH = 0;
      for (const st of items) {
        if (x + st.w > f.w - 0.5 && x > 1) {
          x = 1;
          y += rowH + 1;
          rowH = 0;
        }
        d.places[st.id] = { floorKey: f.key, x, y, w: Math.min(st.w, f.w), h: st.h, rot: 0 };
        x += st.w + 1;
        rowH = Math.max(rowH, st.h);
      }
      f.h = Math.min(80, Math.max(f.h, snap(y + rowH + 1)));
    });
  };
  const removeSel = () => {
    const s = sel();
    if (!s) return;
    edit((d) => {
      if (s.type === 'st') delete d.places[s.id];
      else {
        const f = curFloor(d);
        if (s.type === 'room') f.rooms = f.rooms.filter((r) => r.id !== s.id);
        else f.items = f.items.filter((r) => r.id !== s.id);
      }
    });
    setSel(null);
  };
  const rotateSel = () => {
    const s = sel();
    if (!s) return;
    edit((d) => {
      const o = target(d, s);
      const f = curFloor(d);
      if (!o || !f) return;
      const w = o.w;
      o.w = Math.min(o.h, f.w);
      o.h = Math.min(w, f.h);
      if (o.rot !== undefined) o.rot = (o.rot + 1) % 4;
      o.x = clamp(o.x, 0, Math.max(0, f.w - o.w));
      o.y = clamp(o.y, 0, Math.max(0, f.h - o.h));
    });
  };
  const sizeSel = (k: 'w' | 'h', delta: number) => {
    const s = sel();
    if (!s) return;
    edit((d) => {
      const o = target(d, s);
      const f = curFloor(d);
      if (!o || !f) return;
      const min = s.type === 'room' ? 1 : s.type === 'st' ? 1.5 : 0.4;
      const max = Math.min(s.type === 'st' ? 12 : 80, k === 'w' ? f.w - o.x : f.h - o.y);
      o[k] = clamp(snap(o[k] + delta), min, max);
    });
  };
  const sizeFloor = (k: 'w' | 'h', delta: number) => {
    edit((d) => {
      const f = curFloor(d);
      if (!f) return;
      const ext = extents(d, f);
      f[k] = clamp(snap(f[k] + delta), k === 'w' ? ext.w : ext.h, 80);
    });
  };

  const save = async () => {
    const d0 = draft();
    if (!d0) return;
    const plain = JSON.parse(snapshot()) as Draft;
    const body = {
      floors: plain.floors.map((f) => ({ key: f.key, name: f.name.trim(), hint: f.hint.trim(), w: f.w, h: f.h, rooms: f.rooms, items: f.items })),
      placements: Object.entries(plain.places)
        .filter(([, p]) => plain.floors.some((f) => f.key === p.floorKey))
        .map(([id, p]) => ({ stationId: Number(id), floorKey: p.floorKey, x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot })),
    };
    const idx = plain.floors.findIndex((f) => f.key === floor()?.key);
    const r = await run(() => planApi.updatePlan<FloorPlan>(body), { success: 'План сохранён' });
    if (!r) return;
    const d = load(r);
    setFloorKey(d.floors[Math.max(0, idx)]?.key ?? d.floors[0]?.key ?? '');
    setSel(null);
  };
  const revert = async () => {
    const c = await confirm({ title: 'Отменить изменения?', message: 'План вернётся к последнему сохранённому виду.', confirmText: 'Отменить изменения', danger: true });
    if (!c.ok) return;
    const d = JSON.parse(saved()) as Draft;
    setState('draft', reconcile(d));
    setFloorKey(d.floors.find((f) => f.key === floor()?.key)?.key ?? d.floors[0]?.key ?? '');
    setSel(null);
  };

  // Клавиатура: стрелки двигают, R поворачивает, Delete убирает
  const onKey = (e: KeyboardEvent) => {
    const s = sel();
    if (!s || /INPUT|SELECT|TEXTAREA/.test((document.activeElement?.tagName ?? '').toUpperCase())) return;
    if (document.querySelector('[data-slot=sheet-overlay]')) return;
    const mv = ({ ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] } as Record<string, [number, number]>)[e.key];
    if (mv) {
      // Клавиша — для плана: строка вкладок настроек её не получает (у React стрелки переключали вкладку)
      e.preventDefault();
      e.stopPropagation();
      edit((d) => {
        const o = target(d, s);
        const f = curFloor(d);
        if (!o || !f) return;
        o.x = clamp(o.x + mv[0], 0, Math.max(0, f.w - o.w));
        o.y = clamp(o.y + mv[1], 0, Math.max(0, f.h - o.h));
      });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      removeSel();
    } else if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') {
      rotateSel();
    } else if (e.key === 'Escape') {
      setSel(null);
    }
  };
  // Фаза перехвата: клавиши плана приходят сюда раньше, чем к кнопке с фокусом (вкладка настроек)
  window.addEventListener('keydown', onKey, true);
  onCleanup(() => window.removeEventListener('keydown', onKey, true));

  const unplaced = () => stations().filter((s) => s.isActive && !draft()?.places[s.id]);
  const header = () => (
    <div class="flex flex-wrap items-center gap-2">
      <Chips
        value={floor()?.key ?? ''}
        onChange={(k) => {
          setFloorKey(k);
          setSel(null);
        }}
        options={(draft()?.floors ?? []).map((f) => ({ value: f.key, label: f.name || 'Без названия' }))}
      />
      <Button tone="ghost" size="sm" icon="plus" onClick={addFloor}>
        Этаж
      </Button>
      <span class="min-w-0 flex-1" />
      <Show when={dirty()}>
        <span class="text-[13px] font-bold text-money-debt">Есть несохранённые изменения</span>
      </Show>
      <Button tone="secondary" size="sm" icon="undo" disabled={!dirty() || pending()} onClick={revert}>
        Отменить
      </Button>
      <Button tone="primary" size="sm" icon="check" disabled={!dirty() || pending()} onClick={save}>
        Сохранить
      </Button>
    </div>
  );

  return (
    <Show
      when={!(planQ.error() || stQ.error())}
      fallback={
        <ErrorState
          message={planQ.error() || stQ.error()}
          onRetry={() => {
            void planQ.refresh();
            void stQ.refresh();
          }}
        />
      }
    >
      <Show when={draft() && stQ.data()} fallback={<Skeleton card lines={6} />}>
        <Show
          when={floor()}
          fallback={
            <Card>
              <Show when={dirty()}>{header()}</Show>
              <EmptyState
                icon="map"
                title="Нарисуйте план клуба"
                text="Создайте этаж, разделите его на комнаты и поставьте точки на свои места. Тогда на странице «Столы» появится живая карта: занятые, свободные, время вышло — с одного взгляда."
                action={
                  <Button tone="primary" icon="plus" onClick={addFloor}>
                    Создать этаж
                  </Button>
                }
              />
            </Card>
          }
        >
          {(fl) => {
            // Точки этажа — по номерам: перетаскивание меняет только координаты, сами фигуры остаются теми же
            const placeIds = createMemo(
              () =>
                Object.keys(draft()!.places)
                  .map(Number)
                  .filter((id) => draft()!.places[id]?.floorKey === fl().key),
              undefined,
              { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) },
            );
            const selType = () => sel()?.type;
            const room = () => (sel()?.type === 'room' ? fl().rooms.find((r) => r.id === (sel() as { id: string }).id) : undefined);
            const item = () => (sel()?.type === 'item' ? fl().items.find((r) => r.id === (sel() as { id: string }).id) : undefined);
            const selSt = () => (sel()?.type === 'st' ? stById().get((sel() as { id: number }).id) : undefined);
            return (
              <div class="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-4 max-[1101px]:grid-cols-[minmax(0,1fr)]">
                <Card class="flex min-w-0 flex-col gap-3">
                  {header()}
                  <div class={planBox}>
                    <svg
                      ref={svg}
                      class="pl-svg pl-edit"
                      viewBox={`-0.7 -0.7 ${fl().w + 1.4} ${fl().h + 1.4}`}
                      onPointerDown={onDown}
                      onPointerMove={onMove}
                      onPointerUp={onUp}
                      onPointerCancel={onUp}
                      role="application"
                      aria-label={`Редактор плана: ${fl().name}`}
                    >
                      <PlanDefs uid={uid} />
                      <FloorBase floor={fl()} uid={uid} />
                      <For each={fl().rooms}>{(r) => <RoomShape room={r} />}</For>
                      <OuterWall floor={fl()} />
                      <For each={fl().items}>{(it) => <ItemShape item={it} />}</For>
                      <For each={placeIds()}>
                        {(id) => {
                          const st = () => stById().get(id);
                          const p = () => draft()!.places[id];
                          return (
                            <StationShape
                              stationId={id}
                              rect={p()}
                              rot={p().rot}
                              pool={st()?.icon === 'billiard'}
                              name={st()?.name ?? `Точка ${id}`}
                              time=""
                              sub={st() && !st()!.isActive ? 'выключена' : ''}
                              frac={0}
                              status="free"
                              uid={uid}
                              class={st() && !st()!.isActive ? 'pl-dim' : ''}
                            />
                          );
                        }}
                      </For>
                      <Show when={selected()}>
                        {(s) => (
                          <>
                            <rect class="pe-sel" x={s().x - 0.12} y={s().y - 0.12} width={s().w + 0.24} height={s().h + 0.24} rx={0.2} />
                            <circle class="pe-handle" data-handle="1" cx={s().x + s().w} cy={s().y + s().h} r={0.36} />
                          </>
                        )}
                      </Show>
                    </svg>
                  </div>
                  <div class="text-[12px] leading-[1.6] text-faint [&_kbd]:rounded-[5px] [&_kbd]:border [&_kbd]:border-border-strong [&_kbd]:px-[5px] [&_kbd]:py-px [&_kbd]:[font-family:ui-monospace,Menlo,monospace] [&_kbd]:text-[11px] [&_kbd]:text-muted-foreground">
                    Клетка — 1 метр. Тяните мышкой комнаты, столы и предметы; синий кружок в углу меняет размер. <kbd>←↑→↓</kbd> сдвигают, <kbd>R</kbd> поворачивает, <kbd>Delete</kbd> убирает.
                  </div>
                </Card>

                <PlanInspector
                  floor={fl() as DraftFloor}
                  edit={edit}
                  curFloor={curFloor}
                  selected={selected()}
                  room={room()}
                  item={item()}
                  selSt={selSt()}
                  selType={selType()}
                  sizeFloor={sizeFloor}
                  sizeSel={sizeSel}
                  rotateSel={rotateSel}
                  removeSel={removeSel}
                  removeFloor={() => void removeFloor()}
                  addThing={addThing}
                  unplaced={unplaced()}
                  place={place}
                  placeAll={placeAll}
                />
              </div>
            );
          }}
        </Show>
      </Show>
    </Show>
  );
}
