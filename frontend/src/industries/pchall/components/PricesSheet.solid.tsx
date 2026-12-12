/** @jsxImportSource solid-js */
import { createSignal, For, Index, onMount, Show } from 'solid-js';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, Field, MoneyInput, Segmented, Sheet, SheetActions, formRow, useAction } from '../../../solid/shared/ui';
import type { PricePackage, PriceTariff, Prices, PricesView } from '../pchall.types';
import * as pchallApi from '../pchall.api';

/** 600 → «10:00»; 1440 → «24:00» */
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** «10:00» → 600; пусто или ошибка → null */
const minuteOf = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v >= 0 && v <= 1440 && Number(m[2]) < 60 ? v : null;
};
const DAY_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
/** Неделя с понедельника */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const hoursText = (min: number) => (min % 60 ? `${Math.floor(min / 60)} ч ${min % 60} мин` : `${min / 60} ч`);

/** Пусто — общий тариф и ни одного пакета */
const EMPTY: Prices = { tariffs: [{ zone: '', hourlyRate: 0, bands: [] }], packages: [] };

/** Цены кассы приходят как есть — приводим к виду прайса (общий тариф обязателен) */
function fromReported(r: Prices): Prices {
  const tariffs = (r.tariffs ?? []).map((t) => ({ zone: t.zone ?? '', hourlyRate: t.hourlyRate ?? 0, bands: t.bands ?? [] }));
  if (!tariffs.some((t) => t.zone === '')) tariffs.unshift({ zone: '', hourlyRate: 0, bands: [] });
  return {
    tariffs,
    packages: (r.packages ?? []).map((p) => ({ name: p.name, zone: p.zone ?? '', minutes: p.minutes ?? null, untilMinute: p.untilMinute ?? null, price: p.price ?? 0, saleFrom: p.saleFrom ?? null, saleTo: p.saleTo ?? null })),
  };
}

/** Что не так в прайсе — до отправки на сервер */
function problem(p: Prices): string | null {
  const zones = new Set<string>();
  for (const t of p.tariffs) {
    const z = t.zone.trim().toLowerCase();
    if (zones.has(z)) return t.zone ? `Зона «${t.zone}» указана дважды` : 'Общий тариф указан дважды';
    zones.add(z);
    for (const b of t.bands) if (b.from === b.to) return `${t.zone ? `Зона «${t.zone}»` : 'Общий тариф'}: начало и конец промежутка совпадают`;
  }
  for (const k of p.packages) {
    if (!k.name.trim()) return 'У пакета нет названия';
    if (k.price <= 0) return `Пакет «${k.name.trim()}»: укажите цену`;
    if (k.minutes === null && k.untilMinute === null) return `Пакет «${k.name}»: укажите длительность или «играть до»`;
  }
  return null;
}

/** Тариф зоны: цена часа и необязательные промежутки суток со своей ценой */
function TariffRow(props: { t: PriceTariff; zones: string[]; onChange: (t: PriceTariff) => void; onRemove?: () => void }) {
  const t = () => props.t;
  const general = () => t().zone === '' && !props.onRemove;
  const setBand = (i: number, b: Partial<PriceTariff['bands'][number]>) => props.onChange({ ...t(), bands: t().bands.map((x, j) => (j === i ? { ...x, ...b } : x)) });
  return (
    <div class="flex flex-col gap-2 rounded-md border border-border p-3">
      <div class={formRow}>
        <Field label={general() ? 'Общий тариф' : 'Зона'} hint={general() ? 'Для всех зон без своего тарифа' : undefined}>
          <Show when={props.onRemove} fallback={<Input value="Все зоны" disabled />}>
            <Input value={t().zone} onInput={(e) => props.onChange({ ...t(), zone: e.currentTarget.value })} maxLength={30} placeholder="VIP" list="pc-zones" />
          </Show>
        </Field>
        <Field label="Цена часа">
          <MoneyInput value={t().hourlyRate} onChange={(v) => props.onChange({ ...t(), hourlyRate: v ?? 0 })} />
        </Field>
      </div>
      <Index each={t().bands}>
        {(b, i) => (
          <div class="flex flex-col gap-2 rounded-md bg-surface-2 p-2.5">
            <div class={formRow}>
              <Field label="С">
                <Input type="time" lang="ru" value={clock(b().from % 1440)} onInput={(e) => setBand(i, { from: minuteOf(e.currentTarget.value) ?? b().from })} />
              </Field>
              <Field label="До">
                <Input type="time" lang="ru" value={clock(b().to % 1440)} onInput={(e) => setBand(i, { to: minuteOf(e.currentTarget.value) ?? b().to })} />
              </Field>
            </div>
            <div class="flex items-end gap-2">
              <Field label="Цена часа в эти часы" class="flex-1">
                <MoneyInput value={b().hourlyRate} onChange={(v) => setBand(i, { hourlyRate: v ?? 0 })} />
              </Field>
              <Button tone="ghost" icon="trash" aria-label="Убрать промежуток" onClick={() => props.onChange({ ...t(), bands: t().bands.filter((_, j) => j !== i) })} />
            </div>
            <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Дни недели">
              <For each={WEEK_ORDER}>
                {(d) => {
                  const days = () => b().days ?? [];
                  const on = () => days().includes(d);
                  return (
                    <button
                      type="button"
                      aria-pressed={on()}
                      onClick={() => setBand(i, { days: on() ? days().filter((x) => x !== d) : [...days(), d] })}
                      class="h-10 min-w-11 rounded-md border border-border px-2 text-[13px] font-semibold text-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white"
                    >
                      {DAY_NAMES[d]}
                    </button>
                  );
                }}
              </For>
              <span class="text-[12.5px] text-muted">{(b().days ?? []).length === 0 ? 'каждый день' : 'только в выбранные дни'}</span>
            </div>
          </div>
        )}
      </Index>
      <div class="flex flex-wrap gap-2">
        <Show when={t().bands.length < 8}>
          <Button tone="ghost" icon="plus" onClick={() => props.onChange({ ...t(), bands: [...t().bands, { from: 22 * 60, to: 8 * 60, hourlyRate: t().hourlyRate }] })}>
            Другая цена в часы
          </Button>
        </Show>
        <Show when={props.onRemove}>
          <Button tone="ghost" icon="trash" onClick={() => props.onRemove!()}>
            Убрать зону
          </Button>
        </Show>
      </div>
      <Show when={props.zones.length > 0}>
        <datalist id="pc-zones">
          <For each={props.zones}>{(z) => <option value={z} />}</For>
        </datalist>
      </Show>
    </div>
  );
}

/** Пакет: «3 часа за 25 000» или «ночь до 08:00 за 30 000», можно продавать только в часы */
function PackageRow(props: { p: PricePackage; zones: string[]; onChange: (p: PricePackage) => void; onRemove: () => void }) {
  const p = () => props.p;
  const kind = () => (p().untilMinute !== null ? 'until' : 'minutes');
  const sale = () => p().saleFrom !== null && p().saleTo !== null;
  return (
    <div class="flex flex-col gap-2 rounded-md border border-border p-3">
      <div class={formRow}>
        <Field label="Название">
          <Input value={p().name} onInput={(e) => props.onChange({ ...p(), name: e.currentTarget.value })} maxLength={60} placeholder="3 часа" />
        </Field>
        <Field label="Цена">
          <MoneyInput value={p().price} onChange={(v) => props.onChange({ ...p(), price: v ?? 0 })} />
        </Field>
      </div>
      <Segmented
        block
        value={kind()}
        onChange={(k) => props.onChange(k === 'until' ? { ...p(), minutes: null, untilMinute: p().untilMinute ?? 8 * 60 } : { ...p(), untilMinute: null, minutes: p().minutes ?? 180 })}
        options={[
          { value: 'minutes', label: 'На время' },
          { value: 'until', label: 'Играть до' },
        ]}
      />
      <div class={formRow}>
        <Show
          when={kind() === 'minutes'}
          fallback={
            <Field label="До">
              <Input type="time" lang="ru" value={clock((p().untilMinute ?? 0) % 1440)} onInput={(e) => props.onChange({ ...p(), untilMinute: minuteOf(e.currentTarget.value) ?? p().untilMinute })} />
            </Field>
          }
        >
          <Field label="Минут" hint={p().minutes ? hoursText(p().minutes!) : undefined}>
            <Input
              value={p().minutes ?? ''}
              inputMode="numeric"
              onInput={(e) => props.onChange({ ...p(), minutes: Math.min(4320, Number(e.currentTarget.value.replace(/\D/g, '')) || 0) || null })}
            />
          </Field>
        </Show>
        <Field label="Зона">
          <NativeSelect value={p().zone} onChange={(e) => props.onChange({ ...p(), zone: e.currentTarget.value })}>
            <option value="">любая</option>
            <For each={[...new Set([...props.zones, ...(p().zone ? [p().zone] : [])])]}>{(z) => <option value={z}>{z}</option>}</For>
          </NativeSelect>
        </Field>
      </div>
      <Show when={sale()}>
        <div class={formRow}>
          <Field label="Продаётся с">
            <Input type="time" lang="ru" value={clock((p().saleFrom ?? 0) % 1440)} onInput={(e) => props.onChange({ ...p(), saleFrom: minuteOf(e.currentTarget.value) ?? p().saleFrom })} />
          </Field>
          <Field label="до">
            <Input type="time" lang="ru" value={clock((p().saleTo ?? 0) % 1440)} onInput={(e) => props.onChange({ ...p(), saleTo: minuteOf(e.currentTarget.value) ?? p().saleTo })} />
          </Field>
        </div>
      </Show>
      <div class="flex flex-wrap gap-2">
        <Button tone="ghost" icon={sale() ? 'close' : 'clock'} onClick={() => props.onChange(sale() ? { ...p(), saleFrom: null, saleTo: null } : { ...p(), saleFrom: 22 * 60, saleTo: 2 * 60 })}>
          {sale() ? 'Продавать всегда' : 'Продавать только в часы'}
        </Button>
        <Button tone="ghost" icon="trash" onClick={props.onRemove}>
          Убрать пакет
        </Button>
      </div>
    </div>
  );
}

/**
 * Цены ПК-зала на сайте (как PricesSheet.tsx): тарифы зон и пакеты. Касса зала забирает прайс при обмене (раз в полминуты)
 * и с этого момента цены в кассе не правятся — только здесь. Строки — по месту (Index): поле, в котором печатают,
 * не пересоздаётся при каждой букве.
 */
export default function PricesSheet(props: { onClose: () => void }) {
  const { run, pending } = useAction();
  const [view, setView] = createSignal<PricesView | null>(null);
  const [draft, setDraft] = createSignal<Prices | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  onMount(() => {
    void run(() => pchallApi.prices<PricesView>()).then((v) => {
      if (!v) return;
      setView(v);
      setDraft(v.prices ? { tariffs: v.prices.tariffs, packages: v.prices.packages } : v.reported ? fromReported(v.reported) : EMPTY);
    });
  });

  const zones = () => view()?.zones ?? [];
  const save = async () => {
    const d = draft();
    if (!d) return;
    const bad = problem(d);
    setError(bad);
    if (bad) return;
    const body: Prices = {
      tariffs: d.tariffs.map((t) => ({ ...t, zone: t.zone.trim() })),
      packages: d.packages.map((p) => ({ ...p, name: p.name.trim() })),
    };
    const r = await run(() => pchallApi.savePrices<PricesView>(body), {
      success: 'Цены сохранены — касса зала получит их в течение минуты',
      onError: (e) => {
        setError(e instanceof Error ? e.message : 'Не сохранилось');
      },
    });
    if (r) props.onClose();
  };
  const general = () => draft()?.tariffs.findIndex((t) => t.zone === '') ?? -1;
  const update = (fn: (d: Prices) => Prices) => setDraft((d) => (d ? fn(d) : d));
  const setTariff = (i: number, t: PriceTariff) => update((d) => ({ ...d, tariffs: d.tariffs.map((x, j) => (j === i ? t : x)) }));
  const setPackage = (i: number, p: PricePackage) => update((d) => ({ ...d, packages: d.packages.map((x, j) => (j === i ? p : x)) }));

  return (
    <Sheet
      title="Цены ПК-зала"
      onClose={props.onClose}
      locked={pending()}
      footer={
        <div class="flex w-full flex-col gap-2">
          <Show when={error()}>
            <div class="text-[13px] text-money-out" role="alert">
              {error()}
            </div>
          </Show>
          <SheetActions onCancel={props.onClose} primaryText="Сохранить и отправить в кассу" onPrimary={save} loading={pending()} />
        </div>
      }
    >
      <Show when={draft()} fallback={<div class="text-muted-foreground">Загрузка…</div>}>
        {(d) => (
          <div class="flex flex-col gap-3">
            <div class="text-[13px] text-muted-foreground">
              {view()?.prices
                ? `Касса зала берёт цены отсюда. Последнее изменение: версия ${view()!.prices!.version}.`
                : 'Пока цены ведёт сама касса зала. После сохранения она берёт их отсюда, а в кассе цены больше не правятся.'}
            </div>
            <Show when={view()?.reported}>
              <Button tone="ghost" icon="download" class="self-start" onClick={() => view()?.reported && setDraft(fromReported(view()!.reported!))}>
                Взять цены из кассы
              </Button>
            </Show>

            <div class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Тарифы</div>
            <Show when={general() >= 0}>
              <TariffRow t={d().tariffs[general()]} zones={zones()} onChange={(t) => setTariff(general(), { ...t, zone: '' })} />
            </Show>
            <Index each={d().tariffs}>
              {(t, i) => (
                <Show when={i !== general()}>
                  <TariffRow t={t()} zones={zones()} onChange={(x) => setTariff(i, x)} onRemove={() => update((v) => ({ ...v, tariffs: v.tariffs.filter((_, j) => j !== i) }))} />
                </Show>
              )}
            </Index>
            <Show when={d().tariffs.length < 30}>
              <Button
                tone="secondary"
                icon="plus"
                class="self-start"
                onClick={() =>
                  update((v) => ({ ...v, tariffs: [...v.tariffs, { zone: zones().find((z) => !v.tariffs.some((t) => t.zone === z)) ?? '', hourlyRate: v.tariffs[general()]?.hourlyRate ?? 0, bands: [] }] }))
                }
              >
                Тариф для зоны
              </Button>
            </Show>

            <div class="flex items-center gap-2 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
              Пакеты{' '}
              <Show when={d().packages.length > 0}>
                <Badge>{d().packages.length}</Badge>
              </Show>
            </div>
            <Index each={d().packages}>
              {(p, i) => <PackageRow p={p()} zones={zones()} onChange={(x) => setPackage(i, x)} onRemove={() => update((v) => ({ ...v, packages: v.packages.filter((_, j) => j !== i) }))} />}
            </Index>
            <Show when={d().packages.length < 50}>
              <Button
                tone="secondary"
                icon="plus"
                class="self-start"
                onClick={() => update((v) => ({ ...v, packages: [...v.packages, { name: '', zone: '', minutes: 180, untilMinute: null, price: 0, saleFrom: null, saleTo: null }] }))}
              >
                Пакет
              </Button>
            </Show>
            <Show when={d().packages.length > 0}>
              <div class="text-[12.5px] text-muted-foreground">Убранный пакет перестаёт продаваться; в уже проданных сессиях он остаётся.</div>
            </Show>
          </div>
        )}
      </Show>
    </Sheet>
  );
}
