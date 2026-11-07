import { useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { api } from '../../../shared/api';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Chips, EmptyState, ErrorState, Field, Skeleton, useAction, useConfirm, useToast } from '../../../shared/ui/index';
import type { FloorPlan, PlanItem, PlanItemKind, PlanRect, PlanRoom, RoomType, Station } from '../../../shared/types';
import { FloorBase, ITEM_LABELS, ItemShape, OuterWall, PlanDefs, ROOM_LABELS, RoomShape, StationShape } from './PlanShapes';
import { planBox } from './FloorPlanLive';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';

/** Этаж в черновике: у новых этажей ключ «new-…», у сохранённых — id строкой */
interface DraftFloor {
  key: string;
  name: string;
  hint: string;
  w: number;
  h: number;
  rooms: PlanRoom[];
  items: PlanItem[];
}
interface DraftPlace extends PlanRect {
  floorKey: string;
  rot: number;
}
interface Draft {
  floors: DraftFloor[];
  places: Record<number, DraftPlace>;
}
type Sel = { type: 'room' | 'item'; id: string } | { type: 'st'; id: number } | null;

/** Разделы правой панели: заголовок мелкими заглавными, кнопки парами */
const sec = 'flex flex-col gap-2.5';
const secTitle = 'font-heading text-[12px] font-extrabold tracking-[0.06em] text-muted-foreground uppercase max-[601px]:font-sans';
const row2 = 'grid grid-cols-[1fr_1fr] gap-2 [&_[data-slot=button]]:min-w-0';

const STEP = 0.5;
const snap = (v: number) => Math.round(v / STEP) * STEP;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
let seq = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const fmtM = (v: number) => String(v).replace('.', ',');

function fromPlan(p: FloorPlan): Draft {
  return {
    floors: p.floors.map((f) => ({ key: String(f.id), name: f.name, hint: f.hint, w: f.w, h: f.h, rooms: f.rooms, items: f.items })),
    places: Object.fromEntries(p.placements.map((x) => [x.stationId, { floorKey: String(x.floorId), x: x.x, y: x.y, w: x.w, h: x.h, rot: x.rot }])),
  };
}
const stationSize = (st: Station) => (st.icon === 'billiard' ? { w: 5, h: 2.8 } : { w: 4, h: 3 });

/** Самый дальний край содержимого этажа — меньше него этаж не уменьшить */
function extents(d: Draft, f: DraftFloor) {
  const rects: PlanRect[] = [...f.rooms, ...f.items, ...Object.values(d.places).filter((p) => p.floorKey === f.key)];
  return { w: Math.max(4, ...rects.map((r) => r.x + r.w)), h: Math.max(4, ...rects.map((r) => r.y + r.h)) };
}

/**
 * Редактор плана зала: этажи, комнаты, двери, касса, барная стойка, лестница и место каждой точки.
 * Всё тянется мышкой по сетке в полметра; сохраняется одной кнопкой.
 */
export default function PlanEditor() {
  const uid = `pe${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const planQ = usePolling(() => api<FloorPlan>('/api/plan'), 0);
  const stQ = usePolling(() => api<Station[]>('/api/stations'), 0);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState('');
  const [floorKey, setFloorKey] = useState('');
  const [sel, setSel] = useState<Sel>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ mode: 'move' | 'resize'; x0: number; y0: number; orig: PlanRect } | null>(null);

  // Первая загрузка: черновик = то, что сохранено на сервере
  useEffect(() => {
    if (planQ.data && draft === null) {
      const d = fromPlan(planQ.data);
      setDraft(d);
      setSaved(JSON.stringify(d));
      setFloorKey(d.floors[0]?.key ?? '');
    }
  }, [planQ.data, draft]);

  const dirty = !!draft && JSON.stringify(draft) !== saved;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const stations = useMemo(() => stQ.data ?? [], [stQ.data]);
  const stById = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const floor = draft?.floors.find((f) => f.key === floorKey) ?? draft?.floors[0];

  const edit = useCallback((fn: (d: Draft) => void) => {
    setDraft((cur) => {
      if (!cur) return cur;
      const next = structuredClone(cur);
      fn(next);
      return next;
    });
  }, []);

  /** Ссылка на выбранный объект внутри черновика (для изменения на месте) */
  const target = (d: Draft, s: Sel): (PlanRect & { rot?: number }) | null => {
    if (!s) return null;
    if (s.type === 'st') return d.places[s.id] ?? null;
    const f = d.floors.find((x) => x.key === (floor?.key ?? ''));
    if (!f) return null;
    return (s.type === 'room' ? f.rooms : f.items).find((x) => x.id === s.id) ?? null;
  };
  const selected = draft ? target(draft, sel) : null;
  const curFloor = (d: Draft) => d.floors.find((x) => x.key === floor?.key)!;

  // ---------- Мышь и палец ----------
  const point = (e: ReactPointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
  };
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !draft || !floor) return;
    const el = e.target as Element;
    const p = point(e);
    if (el.closest('[data-handle]') && selected) {
      drag.current = { mode: 'resize', x0: p.x, y0: p.y, orig: { ...selected } };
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
      const o = target(draft, s);
      if (!o) return;
      drag.current = { mode: 'move', x0: p.x, y0: p.y, orig: { ...o } };
    }
    svgRef.current?.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const dr = drag.current;
    if (!dr || !sel) return;
    const p = point(e);
    const dx = p.x - dr.x0;
    const dy = p.y - dr.y0;
    edit((d) => {
      const o = target(d, sel);
      const f = curFloor(d);
      if (!o || !f) return;
      if (dr.mode === 'move') {
        o.x = clamp(snap(dr.orig.x + dx), 0, Math.max(0, f.w - o.w));
        o.y = clamp(snap(dr.orig.y + dy), 0, Math.max(0, f.h - o.h));
      } else {
        const min = sel.type === 'room' ? 1 : sel.type === 'st' ? 1.5 : 0.4;
        o.w = clamp(snap(dr.orig.w + dx), min, Math.min(sel.type === 'st' ? 12 : 80, f.w - o.x));
        o.h = clamp(snap(dr.orig.h + dy), min, Math.min(sel.type === 'st' ? 12 : 80, f.h - o.y));
      }
    });
  };
  const onUp = () => {
    drag.current = null;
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
    if (!draft || !floor) return;
    const onIt = Object.values(draft.places).filter((p) => p.floorKey === floor.key).length;
    const c = await confirm({
      title: `Удалить «${floor.name}»?`,
      message: `Комнаты и предметы этажа удалятся${onIt ? `, а ${onIt} точ. вернутся в список «Не на плане»` : ''}. Сами точки и их сессии не затрагиваются.`,
      confirmText: 'Удалить этаж',
      danger: true,
    });
    if (!c.ok) return;
    edit((d) => {
      d.floors = d.floors.filter((f) => f.key !== floor.key);
      for (const [id, p] of Object.entries(d.places)) if (p.floorKey === floor.key) delete d.places[Number(id)];
    });
    setFloorKey(draft.floors.find((f) => f.key !== floor.key)?.key ?? '');
    setSel(null);
  };
  const addThing = (kind: 'room' | PlanItemKind) => {
    if (!floor) return;
    const cx = snap(floor.w / 2);
    const cy = snap(floor.h / 2);
    if (kind === 'room') {
      const id = newId('r');
      const w = Math.min(6, floor.w);
      const h = Math.min(4, floor.h);
      edit((d) => {
        curFloor(d).rooms.push({ id, name: 'Комната', type: 'ps' as RoomType, x: clamp(cx - w / 2, 0, floor.w - w), y: clamp(cy - h / 2, 0, floor.h - h), w, h });
      });
      setSel({ type: 'room', id });
    } else {
      const id = newId('i');
      const [w, h] = ({ door: [1.4, 0.4], desk: [3, 1.2], counter: [1.2, 4], stairs: [3.4, 1.8] } as Record<PlanItemKind, [number, number]>)[kind];
      edit((d) => {
        curFloor(d).items.push({ id, kind, label: kind === 'door' ? '' : ITEM_LABELS[kind], x: clamp(snap(cx - w / 2), 0, floor.w - w), y: clamp(snap(cy - h / 2), 0, floor.h - h), w, h });
      });
      setSel({ type: 'item', id });
    }
  };
  const place = (st: Station) => {
    if (!floor) return;
    const { w, h } = stationSize(st);
    const fw = Math.min(w, floor.w);
    const fh = Math.min(h, floor.h);
    edit((d) => {
      d.places[st.id] = { floorKey: floor.key, x: clamp(snap(floor.w / 2 - fw / 2), 0, floor.w - fw), y: clamp(snap(floor.h / 2 - fh / 2), 0, floor.h - fh), w: fw, h: fh, rot: 0 };
    });
    setSel({ type: 'st', id: st.id });
  };
  /** Расставить все неразмещённые точки рядами; если не влезают — этаж станет длиннее */
  const placeAll = (list: Station[]) => {
    if (!floor) return;
    edit((d) => {
      const f = curFloor(d);
      let x = 1;
      let y = 1;
      let rowH = 0;
      for (const st of list) {
        const { w, h } = stationSize(st);
        if (x + w > f.w - 0.5 && x > 1) {
          x = 1;
          y += rowH + 1;
          rowH = 0;
        }
        d.places[st.id] = { floorKey: f.key, x, y, w: Math.min(w, f.w), h, rot: 0 };
        x += w + 1;
        rowH = Math.max(rowH, h);
      }
      f.h = Math.min(80, Math.max(f.h, snap(y + rowH + 1)));
    });
  };
  const removeSel = () => {
    if (!sel) return;
    edit((d) => {
      if (sel.type === 'st') delete d.places[sel.id];
      else {
        const f = curFloor(d);
        if (sel.type === 'room') f.rooms = f.rooms.filter((r) => r.id !== sel.id);
        else f.items = f.items.filter((r) => r.id !== sel.id);
      }
    });
    setSel(null);
  };
  const rotateSel = () => {
    if (!sel) return;
    edit((d) => {
      const o = target(d, sel);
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
    if (!sel) return;
    edit((d) => {
      const o = target(d, sel);
      const f = curFloor(d);
      if (!o || !f) return;
      const min = sel.type === 'room' ? 1 : sel.type === 'st' ? 1.5 : 0.4;
      const max = Math.min(sel.type === 'st' ? 12 : 80, k === 'w' ? f.w - o.x : f.h - o.y);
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
    if (!draft) return;
    const body = {
      floors: draft.floors.map((f) => ({ key: f.key, name: f.name.trim(), hint: f.hint.trim(), w: f.w, h: f.h, rooms: f.rooms, items: f.items })),
      placements: Object.entries(draft.places)
        .filter(([, p]) => draft.floors.some((f) => f.key === p.floorKey))
        .map(([id, p]) => ({ stationId: Number(id), floorKey: p.floorKey, x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot })),
    };
    const idx = draft.floors.findIndex((f) => f.key === floor?.key);
    const r = await run(() => api<FloorPlan>('/api/plan', { method: 'PUT', body }), { success: 'План сохранён' });
    if (!r) return;
    const d = fromPlan(r);
    setDraft(d);
    setSaved(JSON.stringify(d));
    setFloorKey(d.floors[Math.max(0, idx)]?.key ?? d.floors[0]?.key ?? '');
    setSel(null);
  };
  const revert = async () => {
    const c = await confirm({ title: 'Отменить изменения?', message: 'План вернётся к последнему сохранённому виду.', confirmText: 'Отменить изменения', danger: true });
    if (!c.ok) return;
    const d = JSON.parse(saved) as Draft;
    setDraft(d);
    setFloorKey(d.floors.find((f) => f.key === floor?.key)?.key ?? d.floors[0]?.key ?? '');
    setSel(null);
  };

  // Клавиатура: стрелки двигают, R поворачивает, Delete убирает
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!sel || /INPUT|SELECT|TEXTAREA/.test((document.activeElement?.tagName ?? '').toUpperCase())) return;
      if (document.querySelector('[data-slot=sheet-overlay]')) return;
      const mv = ({ ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] } as Record<string, [number, number]>)[e.key];
      if (mv) {
        e.preventDefault();
        edit((d) => {
          const o = target(d, sel);
          const f = curFloor(d);
          if (!o || !f) return;
          o.x = clamp(o.x + mv[0], 0, Math.max(0, f.w - o.w));
          o.y = clamp(o.y + mv[1], 0, Math.max(0, f.h - o.h));
        });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeSel();
      } else if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') {
        rotateSel();
      } else if (e.key === 'Escape') {
        setSel(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (planQ.error || stQ.error) return <ErrorState message={planQ.error || stQ.error} onRetry={() => { planQ.refresh(); stQ.refresh(); }} />;
  if (!draft || !stQ.data) return <Skeleton card lines={6} />;

  const unplaced = stations.filter((s) => s.isActive && !draft.places[s.id]);
  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <Chips
        value={floor?.key ?? ''}
        onChange={(k) => {
          setFloorKey(k);
          setSel(null);
        }}
        options={draft.floors.map((f) => ({ value: f.key, label: f.name || 'Без названия' }))}
      />
      <Button tone="ghost" size="sm" icon="plus" onClick={addFloor}>
        Этаж
      </Button>
      <span className="min-w-0 flex-1" />
      {dirty && <span className="text-[13px] font-bold text-money-debt">Есть несохранённые изменения</span>}
      <Button tone="secondary" size="sm" icon="undo" disabled={!dirty || pending} onClick={revert}>
        Отменить
      </Button>
      <Button tone="primary" size="sm" icon="check" disabled={!dirty || pending} onClick={save}>
        Сохранить
      </Button>
    </div>
  );

  if (!floor) {
    return (
      <Card>
        {dirty && header}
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
    );
  }

  const placesHere = Object.entries(draft.places).filter(([, p]) => p.floorKey === floor.key);
  const selType = sel?.type;
  const room = selType === 'room' ? floor.rooms.find((r) => r.id === (sel as { id: string }).id) : undefined;
  const item = selType === 'item' ? floor.items.find((r) => r.id === (sel as { id: string }).id) : undefined;
  const selSt = selType === 'st' ? stById.get((sel as { id: number }).id) : undefined;

  const stepper = (label: string, value: number, onStep: (d: number) => void) => (
    <div
      className="grid h-11 grid-cols-[34px_1fr_34px] items-center overflow-hidden rounded-md border border-border-strong bg-background [&>button]:grid [&>button]:h-full [&>button]:place-items-center [&>button]:text-muted-foreground [&>button:hover]:bg-surface-2 [&>button:hover]:text-foreground"
      aria-label={label}
    >
      <button type="button" onClick={() => onStep(-STEP)} aria-label={`${label}: меньше`}>
        <Icon name="minus" size={16} />
      </button>
      <span className="flex flex-col items-center text-[13px] leading-[1.1] font-extrabold whitespace-nowrap tabular-nums">
        <small className="text-[10px] font-bold tracking-[0.04em] text-muted-foreground uppercase">{label}</small>
        {fmtM(value)} м
      </span>
      <button type="button" onClick={() => onStep(STEP)} aria-label={`${label}: больше`}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-4 max-[1101px]:grid-cols-[minmax(0,1fr)]">
      <Card className="flex min-w-0 flex-col gap-3">
        {header}
        <div className={planBox}>
          <svg
            ref={svgRef}
            className="pl-svg pl-edit"
            viewBox={`-0.7 -0.7 ${floor.w + 1.4} ${floor.h + 1.4}`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            role="application"
            aria-label={`Редактор плана: ${floor.name}`}
          >
            <PlanDefs uid={uid} />
            <FloorBase floor={floor} uid={uid} />
            {floor.rooms.map((r) => (
              <RoomShape key={r.id} room={r} />
            ))}
            <OuterWall floor={floor} />
            {floor.items.map((it) => (
              <ItemShape key={it.id} item={it} />
            ))}
            {placesHere.map(([id, p]) => {
              const st = stById.get(Number(id));
              return (
                <StationShape
                  key={id}
                  stationId={Number(id)}
                  rect={p}
                  rot={p.rot}
                  pool={st?.icon === 'billiard'}
                  name={st?.name ?? `Точка ${id}`}
                  time=""
                  sub={st && !st.isActive ? 'выключена' : ''}
                  frac={0}
                  status="free"
                  uid={uid}
                  className={st && !st.isActive ? 'pl-dim' : ''}
                />
              );
            })}
            {selected && (
              <>
                <rect className="pe-sel" x={selected.x - 0.12} y={selected.y - 0.12} width={selected.w + 0.24} height={selected.h + 0.24} rx={0.2} />
                <circle className="pe-handle" data-handle="1" cx={selected.x + selected.w} cy={selected.y + selected.h} r={0.36} />
              </>
            )}
          </svg>
        </div>
        <div className="text-[12px] leading-[1.6] text-faint [&_kbd]:rounded-[5px] [&_kbd]:border [&_kbd]:border-border-strong [&_kbd]:px-[5px] [&_kbd]:py-px [&_kbd]:[font-family:ui-monospace,Menlo,monospace] [&_kbd]:text-[11px] [&_kbd]:text-muted-foreground">
          Клетка — 1 метр. Тяните мышкой комнаты, столы и предметы; синий кружок в углу меняет размер. <kbd>←↑→↓</kbd> сдвигают, <kbd>R</kbd>{' '}
          поворачивает, <kbd>Delete</kbd> убирает.
        </div>
      </Card>

      <Card asChild className="flex flex-col gap-0 [&>section+section]:mt-4 [&>section+section]:border-t [&>section+section]:border-border [&>section+section]:pt-4"><aside>
        <section className={sec}>
          <h3 className={secTitle}>Этаж</h3>
          <Field label="Название">
            <Input
              type="text"
              maxLength={24}
              value={floor.name}
              onChange={(e) => edit((d) => void (curFloor(d).name = e.target.value))}
              placeholder="2 этаж"
            />
          </Field>
          <Field label="Подпись" hint="Необязательно: «PlayStation», «Бильярд»">
            <Input type="text" maxLength={30} value={floor.hint} onChange={(e) => edit((d) => void (curFloor(d).hint = e.target.value))} />
          </Field>
          <div className={row2}>
            {stepper('Ширина', floor.w, (v) => sizeFloor('w', v * 2))}
            {stepper('Длина', floor.h, (v) => sizeFloor('h', v * 2))}
          </div>
          <Button tone="ghost" size="sm" icon="trash" onClick={removeFloor}>
            Удалить этаж
          </Button>
        </section>

        <section className={sec}>
          <h3 className={secTitle}>Выбрано</h3>
          {!selected ? (
            <p className="text-muted-foreground text-[13px] leading-[1.5]">Нажмите на комнату, стол или предмет на плане — здесь появятся его настройки.</p>
          ) : room ? (
            <>
              <Field label="Название комнаты">
                <Input type="text" maxLength={30} value={room.name} onChange={(e) => edit((d) => void (curFloor(d).rooms.find((r) => r.id === room.id)!.name = e.target.value))} />
              </Field>
              <Field label="Что это">
                <NativeSelect value={room.type} onChange={(e) => edit((d) => void (curFloor(d).rooms.find((r) => r.id === room.id)!.type = e.target.value as RoomType))}>
                  {Object.entries(ROOM_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </>
          ) : item ? (
            <Field label={`${ITEM_LABELS[item.kind]} · подпись`}>
              <Input type="text" maxLength={24} value={item.label} onChange={(e) => edit((d) => void (curFloor(d).items.find((r) => r.id === item.id)!.label = e.target.value))} />
            </Field>
          ) : (
            <>
              <div className="text-[17px] font-extrabold">{selSt?.name ?? 'Точка'}</div>
              <p className="text-muted-foreground text-[13px] leading-[1.5]">Название и цену точки меняют в «Настройки → Точки». Здесь — только её место на плане.</p>
            </>
          )}
          {selected && (
            <>
              <div className={row2}>
                {stepper('Ширина', selected.w, (v) => sizeSel('w', v))}
                {stepper('Длина', selected.h, (v) => sizeSel('h', v))}
              </div>
              <div className={row2}>
                {selType !== 'room' && (
                  <Button tone="secondary" size="sm" icon="refresh" onClick={rotateSel}>
                    Повернуть
                  </Button>
                )}
                <Button tone="danger" size="sm" icon="trash" onClick={removeSel}>
                  {selType === 'st' ? 'Убрать' : 'Удалить'}
                </Button>
              </div>
            </>
          )}
        </section>

        <section className={sec}>
          <h3 className={secTitle}>Добавить на план</h3>
          <div className={row2}>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => addThing('room')}>
              Комната
            </Button>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => addThing('door')}>
              Дверь
            </Button>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => addThing('desk')}>
              Касса
            </Button>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => addThing('counter')}>
              Бар-стойка
            </Button>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => addThing('stairs')}>
              Лестница
            </Button>
          </div>
        </section>

        <section className={sec}>
          <h3 className={secTitle}>Точки не на плане</h3>
          {unplaced.length === 0 ? (
            <p className="text-muted-foreground text-[13px] leading-[1.5]">Все точки расставлены.</p>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                {unplaced.map((s) => (
                  <button key={s.id} type="button" className="flex min-h-10 items-center gap-2.5 rounded-md border border-border bg-surface-2 px-3 text-left font-bold hover:border-primary" onClick={() => place(s)}>
                    <Icon name={s.icon === 'billiard' ? 'billiard' : 'gamepad'} size={20} />
                    <span className="min-w-0 flex-1">{s.name}</span>
                    <span className="text-[12px] font-semibold text-muted-foreground">поставить</span>
                  </button>
                ))}
              </div>
              {unplaced.length > 1 && (
                <Button
                  tone="ghost"
                  size="sm"
                  icon="grid"
                  onClick={() => {
                    placeAll(unplaced);
                    toast.success(`Расставлено: ${unplaced.length}. Перетащите их на свои места`);
                  }}
                >
                  Расставить все на этот этаж
                </Button>
              )}
            </>
          )}
        </section>
      </aside></Card>
    </div>
  );
}
