import { Icon } from '../../../shared/icons';
import { Button, Field, useToast } from '../../../shared/ui';
import type { PlanItem, PlanItemKind, PlanRect, PlanRoom, RoomType } from '../plan.types';
import type { Station } from '../../../industries/club/stations';
import { ITEM_LABELS, ROOM_LABELS } from './PlanShapes';
import { STEP, fmtM, type Draft, type DraftFloor } from './draft';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Card } from '@/components/ui/card';

const sec = 'flex flex-col gap-2.5';
const secTitle = 'font-heading text-[12px] font-extrabold tracking-[0.06em] text-muted-foreground uppercase max-[601px]:font-sans';
const row2 = 'grid grid-cols-[1fr_1fr] gap-2 [&_[data-slot=button]]:min-w-0';

export default function PlanInspector({
  floor, edit, curFloor, selected, room, item, selSt, selType,
  sizeFloor, sizeSel, rotateSel, removeSel, removeFloor, addThing, unplaced, place, placeAll,
}: {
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
  );
}
