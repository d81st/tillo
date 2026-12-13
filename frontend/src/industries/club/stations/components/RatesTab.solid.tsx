/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDuration, formatUZS } from '../../../../shared/format';
import { intRange, money, required, time } from '../../../../shared/validate';
import type { Package, RatePlan } from '../../../../core/settings/settings.types';
import * as settingsApi from '../../../../core/settings/settings.api';
import { useAuth } from '../../../../solid/shared/auth';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Icon } from '../../../../solid/shared/icons.solid';
import TimePicker from '../../../../solid/shared/TimePicker.solid';
import { Card, Input, NativeSelect } from '../../../../solid/components/ui/parts.solid';
import { Badge, Button, DurationStepper, EmptyState, Field, Menu, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, sectionTitle, useAction, useConfirm, useFormError } from '../../../../solid/shared/ui';
import MembershipPlansCard from '../../memberships/components/MembershipPlansCard.solid';
import type { Station } from '../stations.types';
import * as stationsApi from '../stations.api';

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/** Выбор зоны для тарифа или пакета: «Все точки» или одна из зон, заданных у точек */
function ZoneSelect(props: { zones: string[]; value: string; onChange: (v: string) => void }) {
  const options = () => (props.value && !props.zones.includes(props.value) ? [...props.zones, props.value] : props.zones);
  return (
    <NativeSelect value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)}>
      <option value="">Все точки</option>
      <For each={options()}>{(z) => <option value={z}>Зона «{z}»</option>}</For>
    </NativeSelect>
  );
}

function daysLabel(mask: number) {
  if (mask === 127) return 'каждый день';
  if (mask === 96) return 'выходные';
  if (mask === 31) return 'будни';
  return DAYS.filter((_, i) => mask & (1 << i)).join(', ');
}

function PlanSheet(props: { plan: RatePlan | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const plan = props.plan;
  const { run, pending } = useAction();
  const [name, setName] = createSignal(plan?.name ?? 'Ночной');
  const [zone, setZone] = createSignal(plan?.zone ?? '');
  const [startsAt, setStartsAt] = createSignal(plan?.startsAt ?? '22:00');
  const [endsAt, setEndsAt] = createSignal(plan?.endsAt ?? '08:00');
  const [mask, setMask] = createSignal(plan?.daysMask ?? 127);
  const [rate, setRate] = createSignal<number | null>(plan?.hourlyRate ?? null);
  const [priority, setPriority] = createSignal(String(plan?.priority ?? 0));
  const [active, setActive] = createSignal(plan?.isActive ?? true);
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название тарифа')],
    ['startsAt', time(startsAt(), 'Укажите время начала')],
    ['endsAt', time(endsAt(), 'Укажите время конца') || (endsAt() === startsAt() && 'Начало и конец совпадают')],
    ['daysMask', mask() === 0 && 'Выберите хотя бы один день недели'],
    ['hourlyRate', money(rate(), 'Укажите тариф за час — можно 0', 0)],
    ['priority', intRange(priority(), -100, 100, 'Приоритет — целое число от −100 до 100', { optional: true })],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = { name: name().trim(), zone: zone() || null, stationId: null, startsAt: startsAt(), endsAt: endsAt(), daysMask: mask(), hourlyRate: rate() ?? 0, priority: Number(priority()) || 0, isActive: active() };
    const r = await run(() => settingsApi.saveRatePlan(plan?.id, body), { success: 'Тариф сохранён', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet title={plan ? 'Тарифный план' : 'Новый тарифный план'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={plan ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Для точек">
        <ZoneSelect zones={props.zones} value={zone()} onChange={setZone} />
      </Field>
      <div class={formRow}>
        <Field label="С" error={form.of('startsAt')}>
          <TimePicker value={startsAt()} onChange={setStartsAt} />
        </Field>
        <Field label="До" error={form.of('endsAt')} hint={endsAt() <= startsAt() ? 'через полночь' : undefined}>
          <TimePicker value={endsAt()} onChange={setEndsAt} />
        </Field>
      </div>
      <Field label="Дни недели" error={form.of('daysMask')} hint="День недели — по времени старта сессии">
        <div class="flex flex-wrap gap-1.5">
          <For each={DAYS}>
            {(d, i) => (
              <button
                type="button"
                class={`h-10 w-[42px] rounded-[10px] border text-[13px] font-semibold ${mask() & (1 << i()) ? 'border-primary bg-primary text-white' : 'border-border bg-surface-2'}`}
                onClick={() => setMask(mask() ^ (1 << i()))}
              >
                {d}
              </button>
            )}
          </For>
        </div>
      </Field>
      <Field label="Тариф, сум/час *" error={form.of('hourlyRate')}>
        <MoneyInput value={rate()} onChange={setRate} />
      </Field>
      <Field label="Приоритет" hint="Если окна пересекаются — выигрывает больший" error={form.of('priority')}>
        <NumberStepper value={priority()} onChange={setPriority} min={-100} max={100} label="Приоритет" />
      </Field>
      <Switch checked={active()} onChange={setActive} label="Действует" />
      <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
        Тариф фиксируется в сессии на момент старта. Групповой тариф точки важнее плана.
      </div>
    </Sheet>
  );
}

function PackageSheet(props: { pkg: Package | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const pkg = props.pkg;
  const { run, pending } = useAction();
  const [name, setName] = createSignal(pkg?.name ?? '');
  const [zone, setZone] = createSignal(pkg?.zone ?? '');
  const [kind, setKind] = createSignal<'duration' | 'until'>(pkg?.kind ?? 'duration');
  const [minutes, setMinutes] = createSignal(String(pkg?.minutes ?? 180));
  const [untilTime, setUntilTime] = createSignal(pkg?.untilTime ?? '08:00');
  const [price, setPrice] = createSignal<number | null>(pkg?.price ?? null);
  const [windowOn, setWindowOn] = createSignal(!!pkg?.availableFrom);
  const [from, setFrom] = createSignal(pkg?.availableFrom ?? '22:00');
  const [to, setTo] = createSignal(pkg?.availableTo ?? '02:00');
  const [active, setActive] = createSignal(pkg?.isActive ?? true);
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название пакета')],
    ['minutes', kind() === 'duration' && intRange(minutes(), 5, 1440, 'Длительность — от 5 минут до 24 часов')],
    ['untilTime', kind() === 'until' && time(untilTime(), 'Укажите время окончания')],
    ['price', money(price(), 'Укажите цену пакета — можно 0', 0)],
    ['availableFrom', windowOn() && (time(from(), 'Укажите время') || (from() === to() && 'Начало и конец совпадают'))],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name().trim(),
      zone: zone() || null,
      kind: kind(),
      minutes: kind() === 'duration' ? Number(minutes()) || null : null,
      untilTime: kind() === 'until' ? untilTime() : null,
      price: price() ?? 0,
      availableFrom: windowOn() ? from() : null,
      availableTo: windowOn() ? to() : null,
      isActive: active(),
      sortOrder: pkg?.sortOrder ?? 0,
    };
    const r = await run(() => settingsApi.savePackage(pkg?.id, body), { success: 'Пакет сохранён', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet title={pkg ? 'Пакет' : 'Новый пакет'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={pkg ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} placeholder="Ночь 22:00–08:00" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Для точек">
        <ZoneSelect zones={props.zones} value={zone()} onChange={setZone} />
      </Field>
      <Field label="Длительность">
        <Segmented
          block
          value={kind()}
          onChange={setKind}
          options={[
            { value: 'duration', label: 'Фиксированная' },
            { value: 'until', label: 'До времени' },
          ]}
        />
      </Field>
      <Show
        when={kind() === 'duration'}
        fallback={
          <Field label="До *" error={form.of('untilTime')} hint="Таймер идёт до этого времени">
            <TimePicker value={untilTime()} onChange={setUntilTime} />
          </Field>
        }
      >
        <Field label="Сколько времени *" error={form.of('minutes')}>
          <DurationStepper value={Number(minutes()) || null} onChange={(v) => setMinutes(String(v))} min={15} max={1440} step={15} />
        </Field>
      </Show>
      <Field label="Цена *" error={form.of('price')}>
        <MoneyInput value={price()} onChange={setPrice} />
      </Field>
      <Switch checked={windowOn()} onChange={setWindowOn} label="Продаётся только в определённые часы" />
      <Show when={windowOn()}>
        <div class={formRow}>
          <Field label="С" error={form.of('availableFrom')}>
            <TimePicker value={from()} onChange={setFrom} />
          </Field>
          <Field label="До">
            <TimePicker value={to()} onChange={setTo} />
          </Field>
        </div>
      </Show>
      <Switch checked={active()} onChange={setActive} label="Активен" />
    </Sheet>
  );
}

/**
 * Тарифы (как RatesTab.tsx): тарифы по времени суток, пакеты, абонементы.
 * Живые данные (темы settings, stations, memberships): план или пакет, добавленный в другом окне, — сразу.
 */
export default function RatesTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const plans = createLiveQuery({ fetch: () => settingsApi.listRatePlans<RatePlan[]>(), topics: ['settings'] });
  const pkgs = createLiveQuery({ fetch: () => settingsApi.listPackages<Package[]>(), topics: ['settings'] });
  const stations = createLiveQuery({ fetch: () => stationsApi.listStations<Station[]>(), topics: ['stations'] });
  const zones = () => [...new Set((stations.data() ?? []).map((x) => x.zone).filter(Boolean))];
  const [planEdit, setPlanEdit] = createSignal<RatePlan | 'new' | null>(null);
  const [pkgEdit, setPkgEdit] = createSignal<Package | 'new' | null>(null);
  const manage = () => can('stations.manage');

  const del = async (what: string, remove: () => Promise<unknown>, reload: () => Promise<void>) => {
    const c = await confirm({ title: `Удалить ${what}?`, message: 'Если он уже использовался в сессиях, он будет выключен.', confirmText: 'Удалить', danger: true });
    if (!c.ok) return;
    const r = await run(remove, { success: 'Удалено' });
    if (r) void reload();
  };

  return (
    <div class="flex flex-col gap-[14px] lg:grid lg:grid-cols-2 lg:items-start">
      <Card as="section" class="flex flex-col gap-2.5">
        <div class={cn(sectionTitle, 'm-0')}>
          <Icon name="clock" size={20} /> Тарифы по времени суток
          <span class="flex-1" />
          <Show when={manage()}>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => setPlanEdit('new')}>
              План
            </Button>
          </Show>
        </div>
        <Show when={!(plans.loading() && !plans.data())} fallback={<Skeleton lines={3} />}>
          <Show when={(plans.data() ?? []).length > 0} fallback={<EmptyState icon="clock" title="Тарифных планов нет" text="Например, «Ночной» 22:00–08:00 или «Выходные» — тариф подставится автоматически при старте." />}>
            <div class={cardList}>
              <For each={plans.data() ?? []}>
                {(p) => (
                  <div {...cardItem()} style={{ opacity: p.isActive ? 1 : 0.55 }}>
                    <div class={itemMain}>
                      <div class={itemTitle}>{p.name}</div>
                      <div class={itemSub}>
                        {p.startsAt}–{p.endsAt} · {daysLabel(p.daysMask)} · {p.zone ? `зона «${p.zone}»` : 'все точки'}
                      </div>
                    </div>
                    <div class={itemSide}>
                      <b class="tabular-nums">{formatUZS(p.hourlyRate)}/ч</b>
                      <Show when={!p.isActive}>
                        <Badge>выключен</Badge>
                      </Show>
                    </div>
                    <Show when={manage()}>
                      <Menu
                        label={p.name}
                        items={[
                          { label: 'Изменить', icon: 'edit', onClick: () => setPlanEdit(p) },
                          { label: 'Удалить', icon: 'trash', danger: true, onClick: () => void del('тарифный план', () => settingsApi.removeRatePlan(p.id), plans.refresh) },
                        ]}
                      />
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Card>
      <Card as="section" class="flex flex-col gap-2.5">
        <div class={cn(sectionTitle, 'm-0')}>
          <Icon name="gift" size={20} /> Пакеты
          <span class="flex-1" />
          <Show when={manage()}>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => setPkgEdit('new')}>
              Пакет
            </Button>
          </Show>
        </div>
        <Show when={!(pkgs.loading() && !pkgs.data())} fallback={<Skeleton lines={3} />}>
          <Show when={(pkgs.data() ?? []).length > 0} fallback={<EmptyState icon="gift" title="Пакетов нет" text="«1 час», «3 часа», «Ночь до 08:00» — фиксированная цена, таймер идёт от пакета." />}>
            <div class={cardList}>
              <For each={pkgs.data() ?? []}>
                {(p) => (
                  <div {...cardItem()} style={{ opacity: p.isActive ? 1 : 0.55 }}>
                    <div class={itemMain}>
                      <div class={itemTitle}>{p.name}</div>
                      <div class={itemSub}>
                        {p.kind === 'until' ? `до ${p.untilTime}` : formatDuration(p.minutes ?? 0)} · {p.zone ? `зона «${p.zone}»` : 'все точки'}
                        {p.availableFrom ? ` · продаётся ${p.availableFrom}–${p.availableTo}` : ''}
                      </div>
                    </div>
                    <div class={itemSide}>
                      <b class="tabular-nums">{formatUZS(p.price)}</b>
                      <Show when={!p.isActive}>
                        <Badge>выключен</Badge>
                      </Show>
                    </div>
                    <Show when={manage()}>
                      <Menu
                        label={p.name}
                        items={[
                          { label: 'Изменить', icon: 'edit', onClick: () => setPkgEdit(p) },
                          { label: 'Удалить', icon: 'trash', danger: true, onClick: () => void del('пакет', () => settingsApi.removePackage(p.id), pkgs.refresh) },
                        ]}
                      />
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Card>
      <MembershipPlansCard zones={zones()} />
      <Show when={planEdit()}>
        {(e) => (
          <PlanSheet
            plan={e() === 'new' ? null : (e() as RatePlan)}
            zones={zones()}
            onClose={() => setPlanEdit(null)}
            onDone={() => {
              setPlanEdit(null);
              void plans.refresh();
            }}
          />
        )}
      </Show>
      <Show when={pkgEdit()}>
        {(e) => (
          <PackageSheet
            pkg={e() === 'new' ? null : (e() as Package)}
            zones={zones()}
            onClose={() => setPkgEdit(null)}
            onDone={() => {
              setPkgEdit(null);
              void pkgs.refresh();
            }}
          />
        )}
      </Show>
    </div>
  );
}
