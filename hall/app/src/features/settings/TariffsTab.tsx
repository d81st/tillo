import { createSignal, For, Index, Show } from 'solid-js';
import { post, put } from '../../shared/api';
import { WEEK_ORDER, dayName, daysLabel, minuteClock, moneyInput, parseMinute, sum, toInt, zoneName } from '../../shared/format';
import { useHall, zonesOf } from '../../shared/hall';
import type { Tariff } from '../../shared/types';
import { Button, Card, Confirm, Empty, Field, Input, MoneyInput, Note, Panel, Select, TimeInput, useAction, useToast } from '../../shared/ui';
import { BonusCard } from './BonusCard';

/** Цена часа: общая и по зонам; в части суток (вечер, ночь) цена может быть другой */

interface BandDraft {
  from: string;
  to: string;
  rate: string;
  days: number[];
}

interface Editing {
  tariff: Tariff;
  isNew: boolean;
  pickZone: boolean;
}

export function TariffsTab() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const tariffs = () => data()?.tariffs ?? [];
  const zones = () => zonesOf(data()?.pcs ?? []).filter(Boolean);
  const free = () => zones().filter((z) => !tariffs().some((t) => t.zone === z));
  const general = () => tariffs().find((t) => t.zone === '');
  const site = () => !!data()?.pricesFromSite;
  const [editing, setEditing] = createSignal<Editing | null>(null);
  const [removing, setRemoving] = createSignal<Tariff | null>(null);

  const remove = (t: Tariff) =>
    run(async () => {
      await post('/tariffs/remove', { zone: t.zone });
      setRemoving(null);
      toast.ok(`Зона «${t.zone}» снова считается по общей цене`);
      await refresh();
    });

  return (
    <>
      <Show when={site()}>
        <Note tone="warn">Цены задаёт владелец на сайте Tillo (Настройки → «ПК-зал» → «Цены зала»). Касса получает их сама при обмене с сайтом; здесь они только для просмотра.</Note>
      </Show>
      <Card
        title="Цена часа"
        action={
          <Show when={!site() && general()}>
            {(g) => (
              <Button size="sm" variant="primary" onClick={() => setEditing({ tariff: { zone: free()[0] ?? '', hourlyRate: g().hourlyRate, bands: [] }, isNew: true, pickZone: true })}>
                Цена для зоны
              </Button>
            )}
          </Show>
        }
      >
        <Show
          when={general()}
          fallback={
            <Empty
              title="Цена часа не задана"
              text="Без неё время не продать. Задайте общую цену — она действует для всех зон, у которых нет своей."
              action={
                <Show when={!site()}>
                  <Button variant="primary" onClick={() => setEditing({ tariff: { zone: '', hourlyRate: 0, bands: [] }, isNew: true, pickZone: false })}>
                    Задать цену
                  </Button>
                </Show>
              }
            />
          }
        >
          {(g) => (
            <ul class="divide-y divide-border">
              <For each={[g(), ...tariffs().filter((t) => t.zone !== '')]}>
                {(t) => (
                  <li class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                    <div class="min-w-0 flex-1 basis-48">
                      <div class="text-sm font-bold">{t.zone ? `Зона «${t.zone}»` : 'Общая цена'}</div>
                      <div class="text-[12px] text-muted">
                        {t.bands.length === 0 ? 'одна цена весь день' : t.bands.map((b) => `${daysLabel(b.days) ? `${daysLabel(b.days)} ` : ''}${minuteClock(b.from)}–${minuteClock(b.to)} — ${sum(b.hourlyRate)}`).join(' · ')}
                        {!t.zone && zones().length > 0 && free().length > 0 && ` · действует для: ${free().map(zoneName).join(', ')}`}
                      </div>
                    </div>
                    <div class="num text-base font-bold">
                      {sum(t.hourlyRate)}
                      <span class="ml-1 text-[12px] font-medium text-muted">/ час</span>
                    </div>
                    <Show when={!site()}>
                      <div class="flex gap-1.5">
                        <Button size="sm" onClick={() => setEditing({ tariff: t, isNew: false, pickZone: false })}>
                          Изменить
                        </Button>
                        <Show when={t.zone}>
                          <Button size="sm" variant="ghost" onClick={() => setRemoving(t)}>
                            Убрать
                          </Button>
                        </Show>
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Show>
      </Card>
      <Note>Начатая минута оплачивается, итог округляется вверх до 100 сум. Идущие сессии считаются по цене, которая была при старте, — новая цена действует для новых гостей.</Note>
      <BonusCard />

      <Show when={editing()} keyed>
        {(e) => <TariffPanel tariff={e.tariff} isNew={e.isNew} pickZone={e.pickZone} zones={free()} onClose={() => setEditing(null)} />}
      </Show>
      <Show when={removing()} keyed>
        {(t) => <Confirm title={`Убрать цену зоны «${t.zone}»?`} text="Зона будет считаться по общей цене." confirmLabel="Убрать" danger busy={busy()} onConfirm={() => void remove(t)} onCancel={() => setRemoving(null)} />}
      </Show>
    </>
  );
}

function TariffPanel(props: { tariff: Tariff; isNew: boolean; pickZone: boolean; zones: string[]; onClose: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const t = props.tariff;
  const [zone, setZone] = createSignal(t.zone);
  const [rate, setRate] = createSignal(t.hourlyRate ? moneyInput(String(t.hourlyRate)) : '');
  const [bands, setBands] = createSignal<BandDraft[]>(t.bands.map((b) => ({ from: minuteClock(b.from), to: minuteClock(b.to), rate: moneyInput(String(b.hourlyRate)), days: b.days ?? [] })));

  const parsed = () => bands().map((b) => ({ from: parseMinute(b.from), to: parseMinute(b.to), hourlyRate: toInt(b.rate), days: b.days }));
  const bandsOk = () => parsed().every((b) => b.from !== null && b.to !== null && b.from !== b.to && b.hourlyRate > 0);
  const ok = () => toInt(rate()) > 0 && bandsOk() && (!props.pickZone || !!zone().trim());
  const patch = (i: number, p: Partial<BandDraft>) => setBands((cur) => cur.map((b, k) => (k === i ? { ...b, ...p } : b)));

  const save = () =>
    run(async () => {
      await put('/tariffs', { zone: zone(), hourlyRate: toInt(rate()), bands: parsed() });
      toast.ok('Цена сохранена');
      await refresh();
      props.onClose();
    });

  return (
    <Panel
      title={props.pickZone ? 'Цена для зоны' : zone() ? `Зона «${zone()}»` : 'Общая цена'}
      subtitle={props.isNew ? 'Новая цена часа' : 'Цена часа'}
      onClose={props.onClose}
      wide
      footer={
        <Button variant="primary" size="lg" class="w-full" disabled={!ok()} busy={busy()} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div class="space-y-4">
        <Show when={props.pickZone}>
          <Show
            when={props.zones.length > 0}
            fallback={
              <Field label="Зона" hint="Название зоны — как у компьютеров в настройках">
                <Input value={zone()} onValue={setZone} maxLength={30} placeholder="VIP" autofocus />
              </Field>
            }
          >
            <Field label="Зона">
              <Select value={zone()} onValue={setZone}>
                <For each={props.zones}>{(z) => <option value={z}>{z}</option>}</For>
              </Select>
            </Field>
          </Show>
        </Show>
        <Field label="Цена часа" hint="Обычная цена — когда не действует ни один промежуток ниже">
          <MoneyInput value={rate()} onChange={setRate} placeholder="0" />
        </Field>

        <div>
          <div class="mb-2 text-[13px] font-medium text-muted">Другая цена в часть суток</div>
          <Show when={bands().length === 0}>
            <Note>Например, ночью с 23:00 до 08:00 час дешевле, а по пятницам и субботам вечером — дороже. Промежуток может переходить через полночь; ночная часть принадлежит дню, когда он начался. Дни не выбраны — цена каждый день.</Note>
          </Show>
          <div class="space-y-2">
            {/* Index, а не For: строка остаётся на месте при правке — поле не теряет фокус */}
            <Index each={bands()}>
              {(b, i) => (
                <div class="space-y-2 rounded-lg border border-border p-2.5">
                  <div class="grid grid-cols-[1fr_1fr_1.4fr_auto] items-end gap-2">
                    <Field label={i === 0 ? 'С' : ''}>
                      <TimeInput value={b().from} onChange={(v) => patch(i, { from: v })} aria-label="С" />
                    </Field>
                    <Field label={i === 0 ? 'До' : ''}>
                      <TimeInput value={b().to} onChange={(v) => patch(i, { to: v })} aria-label="До" />
                    </Field>
                    <Field label={i === 0 ? 'Цена часа' : ''}>
                      <MoneyInput value={b().rate} onChange={(v) => patch(i, { rate: v })} placeholder="0" aria-label="Цена часа" />
                    </Field>
                    <Button variant="ghost" class="px-3" aria-label="Убрать промежуток" onClick={() => setBands((cur) => cur.filter((_, k) => k !== i))}>
                      ✕
                    </Button>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Дни недели">
                    <For each={WEEK_ORDER}>
                      {(d) => {
                        const on = () => b().days.includes(d);
                        return (
                          <button
                            type="button"
                            aria-pressed={on()}
                            onClick={() => patch(i, { days: on() ? b().days.filter((x) => x !== d) : [...b().days, d] })}
                            class={`min-h-9 min-w-10 rounded-md border px-2 text-[13px] font-semibold ${on() ? 'border-accent bg-accent text-white' : 'border-border text-muted'}`}
                          >
                            {dayName(d)}
                          </button>
                        );
                      }}
                    </For>
                    <span class="text-[12px] text-muted">{b().days.length === 0 || b().days.length === 7 ? 'каждый день' : daysLabel(b().days)}</span>
                  </div>
                </div>
              )}
            </Index>
          </div>
          <Show when={bands().length < 8}>
            <Button size="sm" class="mt-3" onClick={() => setBands((cur) => [...cur, { from: '23:00', to: '08:00', rate: '', days: [] }])}>
              Добавить промежуток
            </Button>
          </Show>
          <Show when={bands().length > 0 && !bandsOk()}>
            <div class="mt-2 text-[13px] text-out">У каждого промежутка — время начала, конца и цена больше нуля.</div>
          </Show>
        </div>
      </div>
    </Panel>
  );
}
