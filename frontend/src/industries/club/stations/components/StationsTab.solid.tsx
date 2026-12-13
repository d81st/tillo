/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS, plural } from '../../../../shared/format';
import { STATION_ICONS, stationIcon } from '../../../../shared/station-icons';
import type { StationIcon } from '../../../../shared/types';
import { intRange, money, required } from '../../../../shared/validate';
import { useAuth } from '../../../../solid/shared/auth';
import { createLiveQuery, createMediaQuery } from '../../../../solid/shared/hooks';
import { Icon } from '../../../../solid/shared/icons.solid';
import DataTable from '../../../../solid/shared/DataTable.solid';
import { Alert, Card, Input } from '../../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, Field, Menu, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, Switch, useAction, useConfirm, useFormError } from '../../../../solid/shared/ui';
import { stIcon } from '../stations.classes';
import type { Station } from '../stations.types';
import * as stationsApi from '../stations.api';

const iconOptions = () => STATION_ICONS.map((i) => ({ value: i as StationIcon, label: <Icon name={i} size={20} /> }));
const specsPlaceholder = (icon: StationIcon) => (icon === 'billiard' ? 'Русский, 12 футов' : icon === 'vr' ? 'Quest 3, зона 2×2 м' : 'PS 5, 2 джойстика, 65"');

function StationSheet(props: { st: Station | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const st = props.st;
  const { run, pending } = useAction();
  const [name, setName] = createSignal(st?.name ?? '');
  const [zone, setZone] = createSignal(st?.zone ?? '');
  const [icon, setIcon] = createSignal<StationIcon>(st ? (stationIcon(st.icon) as StationIcon) : 'station');
  const [rate, setRate] = createSignal<number | null>(st?.hourlyRate ?? 15000);
  const [groupEnabled, setGroupEnabled] = createSignal(st?.groupEnabled ?? false);
  const [groupRate, setGroupRate] = createSignal<number | null>(st?.groupRate ?? 18000);
  const [sortOrder, setSortOrder] = createSignal(String(st?.sortOrder ?? 0));
  const [active, setActive] = createSignal(st?.isActive ?? true);
  const [specs, setSpecs] = createSignal(st?.specs ?? '');
  const rateChanged = () => !!st && (rate() !== st.hourlyRate || (groupEnabled() && groupRate() !== st.groupRate));
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название точки')],
    ['hourlyRate', money(rate(), 'Укажите тариф за час — можно 0', 0)],
    ['groupRate', groupEnabled() && money(groupRate(), 'Укажите тариф для компании — можно 0', 0)],
    ['sortOrder', intRange(sortOrder(), -1000, 1000, 'Порядок — целое число', { optional: true })],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name().trim(),
      zone: zone().trim(),
      hourlyRate: rate() ?? 0,
      groupEnabled: groupEnabled(),
      groupRate: groupEnabled() ? groupRate() : null,
      sortOrder: Number(sortOrder()) || 0,
      isActive: active(),
      icon: icon(),
      specs: specs().trim(),
    };
    const r = await run(() => stationsApi.saveStation(st?.id, body), { success: st ? 'Точка сохранена' : 'Точка добавлена', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet title={st ? `Точка — ${st.name}` : 'Новая точка'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={st ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={40} placeholder="PS 5 / Стол 3" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Зона" hint="Необязательно. Точки одной зоны группируются на экране «Столы», например «VIP» или «Зал 1»" error={form.of('zone')}>
        <Input type="text" value={zone()} maxLength={30} list="station-zones" placeholder="Без зоны" onInput={(e) => setZone(e.currentTarget.value)} />
      </Field>
      <datalist id="station-zones">
        <For each={props.zones}>{(z) => <option value={z} />}</For>
      </datalist>
      <Field label="Значок">
        <Segmented block value={icon()} onChange={setIcon} options={iconOptions()} />
      </Field>
      <Field label="Характеристики" hint="Необязательно. Видно на карточке точки — гостю проще выбрать" error={form.of('specs')}>
        <Input type="text" value={specs()} maxLength={120} placeholder={specsPlaceholder(icon())} onInput={(e) => setSpecs(e.currentTarget.value)} />
      </Field>
      <Field label="Тариф, сум/час *" error={form.of('hourlyRate')}>
        <MoneyInput value={rate()} onChange={setRate} />
      </Field>
      <Show when={rateChanged()}>
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span>Изменение затронет только новые сессии — у идущих тариф зафиксирован на старте.</span>
        </Alert>
      </Show>
      <Switch checked={groupEnabled()} onChange={setGroupEnabled} label="Групповой тариф" description="При старте спрашивать число человек; от 3 — отдельная цена" />
      <Show when={groupEnabled()}>
        <Field label="Тариф при 3+ человек, сум/час" error={form.of('groupRate')}>
          <MoneyInput value={groupRate()} onChange={setGroupRate} />
        </Field>
      </Show>
      <Field label="Порядок в сетке" error={form.of('sortOrder')}>
        <NumberStepper value={sortOrder()} onChange={setSortOrder} min={-1000} max={1000} label="Порядок в сетке" />
      </Field>
      <Switch checked={active()} onChange={setActive} label="Точка работает" description="Выключенные точки не показываются на рабочих экранах" />
    </Sheet>
  );
}

/** Сразу несколько одинаковых точек: «PS 1»…«PS 10» в зоне VIP */
function BulkSheet(props: { zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [prefix, setPrefix] = createSignal('PS');
  const [from, setFrom] = createSignal('1');
  const [count, setCount] = createSignal('5');
  const [zone, setZone] = createSignal('');
  const [icon, setIcon] = createSignal<StationIcon>('gamepad');
  const [rate, setRate] = createSignal<number | null>(15000);
  const [specs, setSpecs] = createSignal('');
  const form = useFormError(() => [
    ['prefix', required(prefix(), 'Укажите название')],
    ['from', intRange(from(), 1, 999, 'Номер — от 1 до 999')],
    ['count', intRange(count(), 1, 50, 'За раз — от 1 до 50 точек')],
    ['hourlyRate', money(rate(), 'Укажите тариф за час — можно 0', 0)],
  ]);
  const n = () => Number(count()) || 0;
  const first = () => Number(from()) || 1;
  const preview = () => (n() > 0 ? (n() === 1 ? `${prefix().trim()} ${first()}` : `${prefix().trim()} ${first()} … ${prefix().trim()} ${first() + n() - 1}`) : '');
  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () => stationsApi.createStations<{ names: string[] }>({ prefix: prefix().trim(), from: first(), count: n(), zone: zone().trim(), hourlyRate: rate() ?? 0, icon: icon(), specs: specs().trim() }),
      { success: `Добавлено: ${n()} ${plural(n(), 'точка', 'точки', 'точек')}`, onError: form.handle },
    );
    if (r) props.onDone();
  }
  return (
    <Sheet title="Добавить несколько точек" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={n() > 0 ? `Добавить ${n()}` : 'Добавить'} onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" hint={preview() ? `Получится: ${preview()}` : undefined} error={form.of('prefix')}>
        <Input type="text" value={prefix()} maxLength={30} placeholder="PS" onInput={(e) => setPrefix(e.currentTarget.value)} />
      </Field>
      <div class="grid grid-cols-2 gap-2.5">
        <Field label="С номера" error={form.of('from')}>
          <NumberStepper value={from()} onChange={setFrom} min={1} max={999} label="С номера" />
        </Field>
        <Field label="Сколько" error={form.of('count')}>
          <NumberStepper value={count()} onChange={setCount} min={1} max={50} label="Сколько точек" />
        </Field>
      </div>
      <Field label="Зона" hint="Например, «VIP» или «Стандарт» — у зоны может быть свой тариф">
        <Input type="text" value={zone()} maxLength={30} list="station-zones-bulk" placeholder="Без зоны" onInput={(e) => setZone(e.currentTarget.value)} />
      </Field>
      <datalist id="station-zones-bulk">
        <For each={props.zones}>{(z) => <option value={z} />}</For>
      </datalist>
      <Field label="Значок">
        <Segmented block value={icon()} onChange={setIcon} options={iconOptions()} />
      </Field>
      <Field label="Тариф, сум/час *" error={form.of('hourlyRate')}>
        <MoneyInput value={rate()} onChange={setRate} />
      </Field>
      <Field label="Характеристики">
        <Input type="text" value={specs()} maxLength={120} placeholder={specsPlaceholder(icon())} onInput={(e) => setSpecs(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

/**
 * Управление точками (как StationsTab.tsx) — только здесь; на рабочих экранах карточка открывает сессию.
 * Живые данные (темы stations, sessions): точка, добавленная в другом окне, и «занята» / «свободна» — сразу.
 */
export default function StationsTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const data = createLiveQuery({ fetch: () => stationsApi.listStations<Station[]>(), topics: ['stations', 'sessions'] });
  const desktop = createMediaQuery('(min-width: 1024px)');
  const [edit, setEdit] = createSignal<Station | 'new' | null>(null);
  const [bulk, setBulk] = createSignal(false);
  const all = () => data.data() ?? [];
  const zones = () => [...new Set(all().map((x) => x.zone).filter(Boolean))];
  const manage = () => can('stations.manage');
  // Точки по зонам: на телефоне — сетка карточек под заголовком зоны
  const groups = () => [...new Set(all().map((x) => x.zone || ''))].map((z) => ({ zone: z, items: all().filter((x) => (x.zone || '') === z) }));
  const zoneCount = () => groups().filter((g) => g.zone).length;
  const state = (s: Station) =>
    s.activeSession ? <Badge tone="success">занята</Badge> : !s.isActive ? <Badge tone="danger">выключена</Badge> : <Badge>свободна</Badge>;
  const tariff = (s: Station) => (s.groupEnabled && s.groupRate ? <Badge tone="info">3+ чел.: {formatUZS(s.groupRate)}</Badge> : <span class="text-faint">один тариф</span>);
  const menu = (s: Station) => (
    <Menu
      label={s.name}
      items={[
        { label: 'Изменить', icon: 'edit', onClick: () => setEdit(s) },
        {
          label: 'Удалить',
          icon: 'trash',
          danger: true,
          disabled: !!s.activeSession,
          onClick: async () => {
            const c = await confirm({ title: `Удалить «${s.name}»?`, message: 'Если по точке есть история, она будет выключена, а не удалена.', confirmText: 'Удалить', danger: true });
            if (!c.ok) return;
            const r = await run(() => stationsApi.removeStation<{ deactivated: boolean }>(s.id), { success: 'Готово' });
            if (r) void data.refresh();
          },
        },
      ]}
    />
  );
  const done = () => void data.refresh();
  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-heading text-[15px] font-bold">Точки клуба</div>
          <div class="text-muted-foreground text-[13px]">
            {all().length} {plural(all().length, 'точка', 'точки', 'точек')}
            {zoneCount() > 0 && ` · ${zoneCount()} ${plural(zoneCount(), 'зона', 'зоны', 'зон')}`}
          </div>
        </div>
        <Show when={manage()}>
          <div class="flex flex-none gap-2 max-[600px]:w-full [&>*]:max-[600px]:flex-1">
            <Button tone="secondary" icon="plus" onClick={() => setBulk(true)}>
              Несколько
            </Button>
            <Button tone="primary" icon="plus" onClick={() => setEdit('new')}>
              Добавить точку
            </Button>
          </div>
        </Show>
      </div>
      <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={5} />}>
        <Show when={all().length > 0} fallback={<EmptyState icon="grid" title="Точек нет" text="Добавьте столы и приставки — потом их можно расставить на плане зала." />}>
          <Show
            when={desktop()}
            fallback={
              <For each={groups()}>
                {(g) => (
                  <section class="flex flex-col gap-2.5">
                    <Show when={groups().length > 1}>
                      <div class="flex items-baseline gap-2 text-[12.5px] font-extrabold uppercase tracking-[0.05em] text-muted-foreground">
                        {g.zone || 'Без зоны'} <span class="text-faint">{g.items.length}</span>
                      </div>
                    </Show>
                    <div class="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
                      <For each={g.items}>
                        {(s) => (
                          <Card class={cn('m-0 flex min-w-0 flex-col gap-3 p-[14px]', !s.isActive && 'opacity-60')}>
                            <div class="flex min-w-0 items-start gap-2.5 [&_[data-slot=icon-button]]:mt-[-6px] [&_[data-slot=icon-button]]:mr-[-6px]">
                              <span class={cn(stIcon, 'flex-none bg-surface-2 text-primary')}>
                                <Icon name={stationIcon(s.icon)} size={24} />
                              </span>
                              <div class="flex min-w-0 flex-1 flex-col">
                                <b title={s.name} class="line-clamp-2 text-ellipsis text-[15px] leading-[1.3]">
                                  {s.name}
                                </b>
                                <span class="text-muted-foreground text-[12.5px]">{s.zone || 'без зоны'}</span>
                                <Show when={s.specs}>
                                  <span class="truncate text-[12.5px] text-muted-foreground" title={s.specs ?? undefined}>
                                    {s.specs}
                                  </span>
                                </Show>
                              </div>
                              <Show when={manage()}>{menu(s)}</Show>
                            </div>
                            <div class="flex items-baseline gap-1.5">
                              <span class="tabular-nums font-mono text-[20px] font-bold">{formatUZS(s.hourlyRate)}</span>
                              <small class="text-[13px] text-muted-foreground">в час</small>
                            </div>
                            <div class="flex min-h-6 flex-wrap items-center justify-between gap-1.5 text-[12.5px]">
                              {tariff(s)}
                              {state(s)}
                            </div>
                            <Show when={manage()}>
                              <Button tone="secondary" size="sm" icon="edit" block onClick={() => setEdit(s)}>
                                Изменить
                              </Button>
                            </Show>
                          </Card>
                        )}
                      </For>
                    </div>
                  </section>
                )}
              </For>
            }
          >
            {/* Компьютер: одна таблица по зонам — все точки на одном экране */}
            <DataTable
              caption="Точки клуба"
              rows={[...all()].sort((a, b) => (a.zone || '').localeCompare(b.zone || '') || a.name.localeCompare(b.name))}
              rowKey={(s) => s.id}
              onOpen={manage() ? (s) => setEdit(s) : undefined}
              rowClass={(s) => (!s.isActive ? '[&>td]:opacity-55' : '')}
              columns={[
                {
                  key: 'n',
                  title: 'Точка',
                  render: (s) => (
                    <span class="flex min-w-0 items-center gap-2.5">
                      <span class={cn(stIcon, 'size-8 flex-none bg-surface-2 text-primary')}>
                        <Icon name={stationIcon(s.icon)} size={16} />
                      </span>
                      <span class="flex min-w-0 flex-col">
                        <b class="truncate">{s.name}</b>
                        <Show when={s.specs}>
                          <small class="truncate text-[12px] text-muted-foreground">{s.specs}</small>
                        </Show>
                      </span>
                    </span>
                  ),
                },
                { key: 'z', title: 'Зона', width: '160px', render: (s) => (s.zone ? s.zone : <span class="text-faint">без зоны</span>) },
                { key: 'r', title: 'Цена в час', align: 'right', width: '140px', render: (s) => <b class="whitespace-nowrap tabular-nums">{formatUZS(s.hourlyRate)}</b> },
                { key: 'g', title: 'Тариф', width: '170px', render: tariff },
                { key: 's', title: 'Состояние', width: '120px', render: state },
                ...(manage() ? [{ key: 'm', title: '', width: '52px', align: 'right' as const, render: (s: Station) => <span onClick={(e) => e.stopPropagation()}>{menu(s)}</span> }] : []),
              ]}
            />
          </Show>
        </Show>
      </Show>
      <Show when={bulk()}>
        <BulkSheet
          zones={zones()}
          onClose={() => setBulk(false)}
          onDone={() => {
            setBulk(false);
            done();
          }}
        />
      </Show>
      <Show when={edit()}>
        {(e) => (
          <StationSheet
            st={e() === 'new' ? null : (e() as Station)}
            zones={zones()}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              done();
            }}
          />
        )}
      </Show>
    </div>
  );
}
