import { useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { usePolling } from '../../../shared/hooks';
import { Button, Chips, EmptyState, ErrorState, Skeleton, useAction, useConfirm } from '../../../shared/ui';
import type { FloorPlan, PlanItemKind, PlanRect, RoomType } from '../plan.types';
import type { Station } from '../../../industries/club/stations';
import { FloorBase, ITEM_LABELS, ItemShape, OuterWall, PlanDefs, RoomShape, StationShape } from './PlanShapes';
import { planBox } from './FloorPlanLive';
import { STEP, clamp, extents, fromPlan, newId, snap, stationSize, type Draft, type Sel } from './draft';
import PlanInspector from './PlanInspector';
import { Card } from '@/components/ui/card';
import * as planApi from '../plan.api';
import { stationsApi } from '../../../industries/club/stations';

/**
 * Редактор плана зала: этажи, комнаты, двери, касса, барная стойка, лестница и место каждой точки.
 * Всё тянется мышкой по сетке в полметра; сохраняется одной кнопкой.
 */
export default function PlanEditor() {
  const uid = `pe${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const planQ = usePolling(() => planApi.loadPlan<FloorPlan>(), 0);
  const stQ = usePolling(() => stationsApi.listStations<Station[]>(), 0);
  const { run, pending } = useAction();
  const confirm = useConfirm();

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
    const r = await run(() => planApi.updatePlan<FloorPlan>(body), { success: 'План сохранён' });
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

      <PlanInspector
        floor={floor}
        edit={edit}
        curFloor={curFloor}
        selected={selected}
        room={room}
        item={item}
        selSt={selSt}
        selType={selType}
        sizeFloor={sizeFloor}
        sizeSel={sizeSel}
        rotateSel={rotateSel}
        removeSel={removeSel}
        removeFloor={removeFloor}
        addThing={addThing}
        unplaced={unplaced}
        place={place}
        placeAll={placeAll}
      />
    </div>
  );
}
