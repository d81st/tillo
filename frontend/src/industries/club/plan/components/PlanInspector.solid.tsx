/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Card, Input, NativeSelect } from '../../../../solid/components/ui/parts.solid';
import { Button, Field, useToast } from '../../../../solid/shared/ui';
import type { PlanItem, PlanItemKind, PlanRect, PlanRoom, RoomType } from '../plan.types';
import type { Station } from '../../stations/stations.types';
import { ITEM_LABELS, ROOM_LABELS } from './plan.shapes';
import { STEP, fmtM, type Draft, type DraftFloor } from './draft';

const sec = 'flex flex-col gap-2.5';
const secTitle = 'font-heading text-[12px] font-extrabold tracking-[0.06em] text-muted-foreground uppercase max-[601px]:font-sans';
const row2 = 'grid grid-cols-[1fr_1fr] gap-2 [&_[data-slot=button]]:min-w-0';

function Stepper(props: { label: string; value: number; onStep: (d: number) => void }) {
  return (
    <div
      class="grid h-11 grid-cols-[34px_1fr_34px] items-center overflow-hidden rounded-md border border-border-strong bg-background [&>button]:grid [&>button]:h-full [&>button]:place-items-center [&>button]:text-muted-foreground [&>button:hover]:bg-surface-2 [&>button:hover]:text-foreground"
      aria-label={props.label}
    >
      <button type="button" onClick={() => props.onStep(-STEP)} aria-label={`${props.label}: меньше`}>
        <Icon name="minus" size={16} />
      </button>
      <span class="flex flex-col items-center text-[13px] leading-[1.1] font-extrabold whitespace-nowrap tabular-nums">
        <small class="text-[10px] font-bold tracking-[0.04em] text-muted-foreground uppercase">{props.label}</small>
        {fmtM(props.value)} м
      </span>
      <button type="button" onClick={() => props.onStep(STEP)} aria-label={`${props.label}: больше`}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}

/** Боковая панель редактора плана (как PlanInspector.tsx): этаж, выбранный объект, добавить на план, точки не на плане */
export default function PlanInspector(props: {
  floor: DraftFloor;
  edit: (fn: (d: Draft) => void) => void;
  curFloor: (d: Draft) => DraftFloor;
  selected: (PlanRect & { rot?: number }) | null;
  room?: PlanRoom;
  item?: PlanItem;
  selSt?: Station;
  selType?: 'room' | 'item' | 'st';
  sizeFloor: (k: 'w' | 'h', delta: number) => void;
  sizeSel: (k: 'w' | 'h', delta: number) => void;
  rotateSel: () => void;
  removeSel: () => void;
  removeFloor: () => void;
  addThing: (kind: 'room' | PlanItemKind) => void;
  unplaced: Station[];
  place: (st: Station) => void;
  placeAll: (list: Station[]) => void;
}) {
  const toast = useToast();
  return (
    <Card as="aside" class="flex flex-col gap-0 [&>section+section]:mt-4 [&>section+section]:border-t [&>section+section]:border-border [&>section+section]:pt-4">
      <section class={sec}>
        <h3 class={secTitle}>Этаж</h3>
        <Field label="Название">
          <Input type="text" maxLength={24} value={props.floor.name} onInput={(e) => props.edit((d) => void (props.curFloor(d).name = e.currentTarget.value))} placeholder="2 этаж" />
        </Field>
        <Field label="Подпись" hint="Необязательно: «PlayStation», «Бильярд»">
          <Input type="text" maxLength={30} value={props.floor.hint} onInput={(e) => props.edit((d) => void (props.curFloor(d).hint = e.currentTarget.value))} />
        </Field>
        <div class={row2}>
          <Stepper label="Ширина" value={props.floor.w} onStep={(v) => props.sizeFloor('w', v * 2)} />
          <Stepper label="Длина" value={props.floor.h} onStep={(v) => props.sizeFloor('h', v * 2)} />
        </div>
        <Button tone="ghost" size="sm" icon="trash" onClick={props.removeFloor}>
          Удалить этаж
        </Button>
      </section>

      <section class={sec}>
        <h3 class={secTitle}>Выбрано</h3>
        <Show when={props.selected} fallback={<p class="text-muted-foreground text-[13px] leading-[1.5]">Нажмите на комнату, стол или предмет на плане — здесь появятся его настройки.</p>}>
          <Show
            when={props.room}
            fallback={
              <Show
                when={props.item}
                fallback={
                  <>
                    <div class="text-[17px] font-extrabold">{props.selSt?.name ?? 'Точка'}</div>
                    <p class="text-muted-foreground text-[13px] leading-[1.5]">Название и цену точки меняют в «Настройки → Точки». Здесь — только её место на плане.</p>
                  </>
                }
              >
                {(it) => (
                  <Field label={`${ITEM_LABELS[it().kind]} · подпись`}>
                    <Input type="text" maxLength={24} value={it().label} onInput={(e) => props.edit((d) => void (props.curFloor(d).items.find((r) => r.id === it().id)!.label = e.currentTarget.value))} />
                  </Field>
                )}
              </Show>
            }
          >
            {(room) => (
              <>
                <Field label="Название комнаты">
                  <Input type="text" maxLength={30} value={room().name} onInput={(e) => props.edit((d) => void (props.curFloor(d).rooms.find((r) => r.id === room().id)!.name = e.currentTarget.value))} />
                </Field>
                <Field label="Что это">
                  <NativeSelect value={room().type} onChange={(e) => props.edit((d) => void (props.curFloor(d).rooms.find((r) => r.id === room().id)!.type = e.currentTarget.value as RoomType))}>
                    <For each={Object.entries(ROOM_LABELS)}>{([k, v]) => <option value={k}>{v}</option>}</For>
                  </NativeSelect>
                </Field>
              </>
            )}
          </Show>
          <div class={row2}>
            <Stepper label="Ширина" value={props.selected!.w} onStep={(v) => props.sizeSel('w', v)} />
            <Stepper label="Длина" value={props.selected!.h} onStep={(v) => props.sizeSel('h', v)} />
          </div>
          <div class={row2}>
            <Show when={props.selType !== 'room'}>
              <Button tone="secondary" size="sm" icon="refresh" onClick={props.rotateSel}>
                Повернуть
              </Button>
            </Show>
            <Button tone="danger" size="sm" icon="trash" onClick={props.removeSel}>
              {props.selType === 'st' ? 'Убрать' : 'Удалить'}
            </Button>
          </div>
        </Show>
      </section>

      <section class={sec}>
        <h3 class={secTitle}>Добавить на план</h3>
        <div class={row2}>
          <Button tone="secondary" size="sm" icon="plus" onClick={() => props.addThing('room')}>
            Комната
          </Button>
          <Button tone="secondary" size="sm" icon="plus" onClick={() => props.addThing('door')}>
            Дверь
          </Button>
          <Button tone="secondary" size="sm" icon="plus" onClick={() => props.addThing('desk')}>
            Касса
          </Button>
          <Button tone="secondary" size="sm" icon="plus" onClick={() => props.addThing('counter')}>
            Бар-стойка
          </Button>
          <Button tone="secondary" size="sm" icon="plus" onClick={() => props.addThing('stairs')}>
            Лестница
          </Button>
        </div>
      </section>

      <section class={sec}>
        <h3 class={secTitle}>Точки не на плане</h3>
        <Show when={props.unplaced.length > 0} fallback={<p class="text-muted-foreground text-[13px] leading-[1.5]">Все точки расставлены.</p>}>
          <div class="flex flex-col gap-1.5">
            <For each={props.unplaced}>
              {(s) => (
                <button type="button" class="flex min-h-10 items-center gap-2.5 rounded-md border border-border bg-surface-2 px-3 text-left font-bold hover:border-primary" onClick={() => props.place(s)}>
                  <Icon name={s.icon === 'billiard' ? 'billiard' : 'gamepad'} size={20} />
                  <span class="min-w-0 flex-1">{s.name}</span>
                  <span class="text-[12px] font-semibold text-muted-foreground">поставить</span>
                </button>
              )}
            </For>
          </div>
          <Show when={props.unplaced.length > 1}>
            <Button
              tone="ghost"
              size="sm"
              icon="grid"
              onClick={() => {
                const n = props.unplaced.length;
                props.placeAll(props.unplaced);
                toast.success(`Расставлено: ${n}. Перетащите их на свои места`);
              }}
            >
              Расставить все на этот этаж
            </Button>
          </Show>
        </Show>
      </section>
    </Card>
  );
}
