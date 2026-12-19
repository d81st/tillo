/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { formatDuration, formatUZS, plural } from '../../../shared/format';
import { intRange, money, required } from '../../../shared/validate';
import type { Product } from '../../../core/catalog/catalog.types';
import { recipeError, recipeTotal, type RecipeLine } from '../../../core/bar/recipe';
import * as barApi from '../../../core/bar/bar.api';
import RecipeEditor from '../../../core/bar/components/RecipeEditor.solid';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, Field, MoneyInput, MoreFields, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '../../../solid/shared/ui';
import type { SalonService } from '../salon.types';
import OnlineBookingCard from './OnlineBookingCard.solid';
import * as salonApi from '../salon.api';

function ServiceSheet(props: { s: SalonService | null; categories: string[]; onClose: () => void; onDone: () => void }) {
  const s = props.s;
  const { run, pending } = useAction();
  const { hasModule } = useAuth();
  // Материалы берут со склада — только если склад (каталог) включён
  const withStock = hasModule('bar');
  const products = createLiveQuery({ fetch: () => (withStock ? barApi.listProducts<Product[]>() : Promise.resolve([] as Product[])), topics: withStock ? ['products'] : [] });
  const initialLines: RecipeLine[] = (s?.materials?.items ?? []).map((i) => ({ ingredientId: i.ingredientId, qty: String(i.qty) }));
  const [lines, setLines] = createSignal<RecipeLine[]>(initialLines);
  const materialsCost = () => recipeTotal(lines(), products.data() ?? []);
  const [name, setName] = createSignal(s?.name ?? '');
  const [category, setCategory] = createSignal(s?.category ?? '');
  const [price, setPrice] = createSignal<number | null>(s?.price ?? null);
  const [duration, setDuration] = createSignal(String(s?.durationMin ?? 30));
  const [ownPct, setOwnPct] = createSignal(s?.commissionPct !== null && s?.commissionPct !== undefined);
  const [pct, setPct] = createSignal(String(s?.commissionPct ?? 40));
  const [active, setActive] = createSignal(s?.isActive ?? true);
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название услуги')],
    ['price', money(price(), 'Укажите цену — можно 0', 0)],
    ['durationMin', intRange(duration(), 5, 600, 'Длительность — от 5 до 600 минут')],
    ['commissionPct', ownPct() && intRange(pct(), 0, 100, 'Процент — от 0 до 100')],
    ['materials', lines().length > 0 && recipeError(lines())],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name().trim(),
      category: category().trim(),
      price: price() ?? 0,
      durationMin: Number(duration()),
      commissionPct: ownPct() ? Number(pct()) : null,
      isActive: active(),
      sortOrder: s?.sortOrder ?? 0,
    };
    const items = lines().map((l) => ({ ingredientId: l.ingredientId, qty: Number(l.qty) }));
    const changed = JSON.stringify(items) !== JSON.stringify(initialLines.map((l) => ({ ingredientId: l.ingredientId, qty: Number(l.qty) })));
    const r = await run(
      async () => {
        const saved = await salonApi.saveService<{ id: number }>(s?.id, body);
        const id = s?.id ?? saved.id;
        if (id && changed) await salonApi.saveServiceMaterials(id, { items });
        return saved;
      },
      { success: s ? 'Услуга сохранена' : 'Услуга добавлена', onError: form.handle },
    );
    if (r) props.onDone();
  }

  return (
    <Sheet title={s ? s.name : 'Новая услуга'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={s ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={80} placeholder="Мужская стрижка" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Категория" hint="Необязательно: «Стрижки», «Борода», «Окрашивание» — услуги группируются при записи">
        <Input type="text" value={category()} maxLength={40} list="service-categories" placeholder="Без категории" onInput={(e) => setCategory(e.currentTarget.value)} />
      </Field>
      <datalist id="service-categories">
        <For each={props.categories}>{(c) => <option value={c} />}</For>
      </datalist>
      <Field
        label="Цена *"
        error={form.of('price')}
        hint={lines().length && price() ? `материалы ${formatUZS(materialsCost())} · остаётся ${formatUZS(price()! - materialsCost())} до процента мастеру` : undefined}
      >
        <MoneyInput value={price()} onChange={setPrice} />
      </Field>
      <Field label="Длительность *" error={form.of('durationMin')} hint="По ней считается конец записи: стрижка 30 мин + борода 20 мин = запись на 50 мин">
        <NumberStepper value={duration()} onChange={setDuration} min={5} max={600} step={5} suffix="мин" label="Длительность" />
      </Field>
      <Switch checked={ownPct()} onChange={setOwnPct} label="Свой процент мастеру" description="Выключено — мастер получает свой обычный процент (задаётся в «Сотрудниках»)" />
      <Show when={ownPct()}>
        <Field label="Процент мастеру за эту услугу" error={form.of('commissionPct')}>
          <NumberStepper value={pct()} onChange={setPct} min={0} max={100} step={5} suffix="%" label="Процент мастеру" />
        </Field>
      </Show>
      <Switch checked={active()} onChange={setActive} label="Услуга доступна" description="Скрытые услуги не предлагаются при записи, история сохраняется" />
      <Show when={withStock}>
        <MoreFields
          label="Расход материалов"
          summary={lines().length ? `${lines().length} мат. · ${formatUZS(materialsCost())} на услугу` : 'краска, шампунь, перчатки — спишутся со склада при оплате визита'}
          defaultOpen={lines().length > 0}
        >
          <p class="text-[13px] text-muted-foreground">Сколько уходит на одну услугу. Весовые — в граммах. Себестоимость попадёт в отчёт, процент мастеру не меняется.</p>
          <RecipeEditor lines={lines()} onChange={setLines} products={products.data() ?? []} costLabel="Материалы на услугу" perLabel="на услугу" />
          <Show when={form.of('materials')}>
            <div class="text-[13px] text-destructive">{form.of('materials')}</div>
          </Show>
        </MoreFields>
      </Show>
    </Sheet>
  );
}

/**
 * Справочник услуг салона (как ServicesTab.tsx): цена, длительность, процент мастеру, расход материалов.
 * Живые данные (тема salon): услуга, добавленная или изменённая в другом окне, появляется сама.
 */
export default function ServicesTab() {
  const { can } = useAuth();
  const data = createLiveQuery({ fetch: () => salonApi.listServices<SalonService[]>(), topics: ['salon'] });
  const [edit, setEdit] = createSignal<SalonService | 'new' | null>(null);
  const all = () => data.data() ?? [];
  const categories = () => [...new Set(all().map((s) => s.category).filter(Boolean))];
  const manage = () => can('services.manage');
  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-heading text-[15px] font-bold">Услуги салона</div>
          <div class="text-[13px] text-muted-foreground">
            {all().length} {plural(all().length, 'услуга', 'услуги', 'услуг')}
          </div>
        </div>
        <Show when={manage()}>
          <Button tone="primary" icon="plus" class="flex-none max-[600px]:w-full" onClick={() => setEdit('new')}>
            Добавить услугу
          </Button>
        </Show>
      </div>
      <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={5} />}>
        <Show when={all().length > 0} fallback={<EmptyState icon="scissors" title="Услуг пока нет" text="Добавьте услуги с ценой и длительностью — их выбирают при записи клиента." />}>
          <div class={cardList}>
            <For each={all()}>
              {(s) => (
                <button type="button" {...cardItem({ button: true })} onClick={() => manage() && setEdit(s)} disabled={!manage()}>
                  <div class={itemMain}>
                    <div class={itemTitle}>{s.name}</div>
                    <div class={itemSub}>
                      {s.category ? `${s.category} · ` : ''}
                      {formatDuration(s.durationMin)}
                      {s.commissionPct !== null ? ` · мастеру ${s.commissionPct}%` : ''}
                      {s.materials ? ` · материалы ${formatUZS(s.materials.cost)}` : ''}
                    </div>
                  </div>
                  <div class={itemSide}>
                    <b class="tabular-nums">{formatUZS(s.price)}</b>
                    <Show when={!s.isActive}>
                      <Badge tone="danger">скрыта</Badge>
                    </Show>
                  </div>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <div class="mt-3">
        <OnlineBookingCard />
      </div>
      <Show when={edit()}>
        {(e) => (
          <ServiceSheet
            s={e() === 'new' ? null : (e() as SalonService)}
            categories={categories()}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
    </div>
  );
}
