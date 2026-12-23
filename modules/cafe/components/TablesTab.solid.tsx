import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { plural } from '@/shared/format';
import { intRange, required } from '@/shared/validate';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Input } from '@/solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, Field, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '@/solid/shared/ui';
import type { CafeTable } from '../cafe.types';
import QrMenuCard from './QrMenuCard.solid';
import { rpc } from '@/shared/rpc';

function TableSheet(props: { t: CafeTable | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const t = props.t;
  const { run, pending } = useAction();
  const [name, setName] = createSignal(t?.name ?? '');
  const [zone, setZone] = createSignal(t?.zone ?? '');
  const [seats, setSeats] = createSignal(String(t?.seats ?? 4));
  const [active, setActive] = createSignal(t?.isActive ?? true);
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название стола')],
    ['seats', intRange(seats(), 1, 100, 'Мест — от 1 до 100')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = { name: name().trim(), zone: zone().trim(), seats: Number(seats()), sortOrder: t?.sortOrder ?? 0, isActive: active() };
    const r = await run(() => rpc.cafe.tables.save({ ...body, id: t?.id }), { success: t ? 'Стол сохранён' : 'Стол добавлен', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet title={t ? `Стол «${t.name}»` : 'Новый стол'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={40} placeholder="Стол 1, VIP, Топчан 3" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Зона" hint={props.zones.length ? `Есть: ${props.zones.join(', ')}` : 'Зал, терраса, второй этаж — необязательно'}>
        <Input type="text" value={zone()} maxLength={40} list="cafe-zones" onInput={(e) => setZone(e.currentTarget.value)} />
        <datalist id="cafe-zones">
          <For each={props.zones}>{(z) => <option value={z} />}</For>
        </datalist>
      </Field>
      <Field label="Мест" error={form.of('seats')}>
        <NumberStepper value={seats()} onChange={setSeats} min={1} max={100} label="Мест за столом" />
      </Field>
      <Show when={t}>
        <Switch checked={active()} onChange={setActive} label="Стол работает" description="Выключенный стол не показывается в зале" />
      </Show>
    </Sheet>
  );
}

/** Обслуживание (%) — добавляется к счёту за столом; с собой — без него. Изменили в другом окне — значение обновится само */
function ServiceCard() {
  const { can } = useAuth();
  const data = createLiveQuery({ queryKey: ['cafe.settings.get'], fetch: () => rpc.cafe.settings.get(), topics: ['cafe'] });
  const { run, pending } = useAction();
  const [pct, setPct] = createSignal<string | null>(null);
  const value = () => pct() ?? String(data.data()?.servicePct ?? 0);
  const manage = () => can('tables.manage') || can('settings.manage');
  // Новое значение с сервера — своё несохранённое остаётся, но если оно совпало с новым, поле снова «чистое»
  createEffect(on(() => data.data()?.servicePct, (v) => v !== undefined && pct() === String(v) && setPct(null)));
  return (
    <Show when={data.data()}>
      {(d) => (
        <div class="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
          <div class="font-semibold">Обслуживание</div>
          <div class="text-[13px] text-muted-foreground">Процент к счёту за столом — в пречеке и при оплате отдельной строкой. Заказы с собой — без обслуживания. 0 — не начислять.</div>
          <div class="flex items-center gap-2">
            <div class="w-44">
              <NumberStepper value={value()} onChange={setPct} min={0} max={30} step={1} suffix="%" label="Обслуживание, %" disabled={!manage()} />
            </div>
            <Show when={manage()}>
              <Button
                tone="secondary"
                disabled={pending() || Number(value()) === d().servicePct || !(Number(value()) >= 0 && Number(value()) <= 30)}
                onClick={async () => {
                  const r = await run(() => rpc.cafe.settings.save({ servicePct: Number(value()) }), { success: 'Сохранено' });
                  if (r) {
                    setPct(null);
                    void data.refresh();
                  }
                }}
              >
                Сохранить
              </Button>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}

/**
 * Столы зала кафе (как TablesTab.tsx): название, зона, места; обслуживание и QR-меню.
 * Живые данные (тема cafe): стол, добавленный в другом окне, появляется сам.
 */
export default function TablesTab() {
  const { can } = useAuth();
  const data = createLiveQuery({ fetch: () => rpc.cafe.tables.list({ all: true }), topics: ['cafe'] });
  const [edit, setEdit] = createSignal<CafeTable | 'new' | null>(null);
  const all = () => data.data() ?? [];
  const zones = () => [...new Set(all().map((t) => t.zone).filter(Boolean))];
  const manage = () => can('tables.manage');
  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-heading text-[15px] font-bold">Столы зала</div>
          <div class="text-[13px] text-muted-foreground">{all().filter((t) => t.isActive).length} в работе</div>
        </div>
        <Show when={manage()}>
          <Button tone="primary" icon="plus" class="flex-none max-[600px]:w-full" onClick={() => setEdit('new')}>
            Добавить стол
          </Button>
        </Show>
      </div>
      <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={4} />}>
        <Show when={all().length > 0} fallback={<EmptyState icon="grid" title="Столов пока нет" text="Добавьте столы — официанты будут открывать на них заказы." />}>
          <div class={cardList}>
            <For each={all()}>
              {(t) => (
                <button type="button" {...cardItem({ button: true })} onClick={() => manage() && setEdit(t)} disabled={!manage()}>
                  <div class={itemMain}>
                    <div class={itemTitle}>{t.name}</div>
                    <div class={itemSub}>
                      {t.zone ? `${t.zone} · ` : ''}
                      {t.seats} {plural(t.seats, 'место', 'места', 'мест')}
                    </div>
                  </div>
                  <div class={itemSide}>
                    <Show when={!t.isActive}>
                      <Badge tone="danger">выключен</Badge>
                    </Show>
                  </div>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <ServiceCard />
      <Show when={edit()}>
        {(e) => (
          <TableSheet
            t={e() === 'new' ? null : (e() as CafeTable)}
            zones={zones()}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
      <Show when={can('tables.manage')}>
        <QrMenuCard />
      </Show>
    </div>
  );
}
