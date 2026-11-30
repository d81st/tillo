import { useState } from 'react';
import { useAuth } from '../../../../shared/auth';
import { useMediaQuery, usePolling } from '../../../../shared/hooks';
import { formatUZS, plural } from '../../../../shared/format';
import { Icon, STATION_ICONS, stationIcon } from '../../../../shared/icons';
import { Badge, Button, EmptyState, Field, Menu, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, Switch, useAction, useConfirm, useFormError } from '../../../../shared/ui';
import type { Station } from '..';
import type { StationIcon } from '../../../../shared/types';
import { cn } from '@/lib/utils';
import { stationsApi, stIcon } from '..';
import { intRange, money, required } from '../../../../shared/validate';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import DataTable from '../../../../shared/DataTable';

function StationSheet({ st, zones, onClose, onDone }: { st: Station | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(st?.name ?? '');
  const [zone, setZone] = useState(st?.zone ?? '');
  const [icon, setIcon] = useState<StationIcon>(st ? stationIcon(st.icon) as StationIcon : 'station');
  const [rate, setRate] = useState<number | null>(st?.hourlyRate ?? 15000);
  const [groupEnabled, setGroupEnabled] = useState(st?.groupEnabled ?? false);
  const [groupRate, setGroupRate] = useState<number | null>(st?.groupRate ?? 18000);
  const [sortOrder, setSortOrder] = useState(String(st?.sortOrder ?? 0));
  const [active, setActive] = useState(st?.isActive ?? true);
  const [specs, setSpecs] = useState(st?.specs ?? '');
  const rateChanged = !!st && (rate !== st.hourlyRate || (groupEnabled && groupRate !== st.groupRate));

  const form = useFormError([
    ['name', required(name, 'Укажите название точки')],
    ['hourlyRate', money(rate, 'Укажите тариф за час — можно 0', 0)],
    ['groupRate', groupEnabled && money(groupRate, 'Укажите тариф для компании — можно 0', 0)],
    ['sortOrder', intRange(sortOrder, -1000, 1000, 'Порядок — целое число', { optional: true })],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = { name: name.trim(), zone: zone.trim(), hourlyRate: rate ?? 0, groupEnabled, groupRate: groupEnabled ? groupRate : null, sortOrder: Number(sortOrder) || 0, isActive: active, icon, specs: specs.trim() };
    const r = await run(() => stationsApi.saveStation(st?.id, body), {
      success: st ? 'Точка сохранена' : 'Точка добавлена',
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet title={st ? `Точка — ${st.name}` : 'Новая точка'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={st ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={40} placeholder="PS 5 / Стол 3" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Зона" hint="Необязательно. Точки одной зоны группируются на экране «Столы», например «VIP» или «Зал 1»" error={form.of('zone')}>
        <Input type="text" value={zone} maxLength={30} list="station-zones" placeholder="Без зоны" onChange={(e) => setZone(e.target.value)} />
      </Field>
      <datalist id="station-zones">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      <Field label="Значок">
        <Segmented
          block
          value={icon}
          onChange={setIcon}
          options={STATION_ICONS.map((i) => ({ value: i, label: <Icon name={i} size={20} /> }))}
        />
      </Field>
      <Field label="Характеристики" hint="Необязательно. Видно на карточке точки — гостю проще выбрать" error={form.of('specs')}>
        <Input type="text" value={specs} maxLength={120} placeholder={icon === 'billiard' ? 'Русский, 12 футов' : icon === 'vr' ? 'Quest 3, зона 2×2 м' : 'PS 5, 2 джойстика, 65"'} onChange={(e) => setSpecs(e.target.value)} />
      </Field>
      <Field label="Тариф, сум/час *" error={form.of('hourlyRate')}>
        <MoneyInput value={rate} onChange={setRate} />
      </Field>
      {rateChanged && (
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span>Изменение затронет только новые сессии — у идущих тариф зафиксирован на старте.</span>
        </Alert>
      )}
      <Switch checked={groupEnabled} onChange={setGroupEnabled} label="Групповой тариф" description="При старте спрашивать число человек; от 3 — отдельная цена" />
      {groupEnabled && (
        <Field label="Тариф при 3+ человек, сум/час" error={form.of('groupRate')}>
          <MoneyInput value={groupRate} onChange={setGroupRate} />
        </Field>
      )}
      <Field label="Порядок в сетке" error={form.of('sortOrder')}>
        <NumberStepper value={sortOrder} onChange={setSortOrder} min={-1000} max={1000} label="Порядок в сетке" />
      </Field>
      <Switch checked={active} onChange={setActive} label="Точка работает" description="Выключенные точки не показываются на рабочих экранах" />
    </Sheet>
  );
}

/** Сразу несколько одинаковых точек: «PS 1»…«PS 10» в зоне VIP */
function BulkSheet({ zones, onClose, onDone }: { zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [prefix, setPrefix] = useState('PS');
  const [from, setFrom] = useState('1');
  const [count, setCount] = useState('5');
  const [zone, setZone] = useState('');
  const [icon, setIcon] = useState<StationIcon>('gamepad');
  const [rate, setRate] = useState<number | null>(15000);
  const [specs, setSpecs] = useState('');
  const form = useFormError([
    ['prefix', required(prefix, 'Укажите название')],
    ['from', intRange(from, 1, 999, 'Номер — от 1 до 999')],
    ['count', intRange(count, 1, 50, 'За раз — от 1 до 50 точек')],
    ['hourlyRate', money(rate, 'Укажите тариф за час — можно 0', 0)],
  ]);
  const n = Number(count) || 0;
  const first = Number(from) || 1;
  const preview = n > 0 ? (n === 1 ? `${prefix.trim()} ${first}` : `${prefix.trim()} ${first} … ${prefix.trim()} ${first + n - 1}`) : '';
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => stationsApi.createStations<{ names: string[] }>({ prefix: prefix.trim(), from: first, count: n, zone: zone.trim(), hourlyRate: rate ?? 0, icon, specs: specs.trim() }), {
      success: `Добавлено: ${n} ${plural(n, 'точка', 'точки', 'точек')}`,
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet title="Добавить несколько точек" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={n > 0 ? `Добавить ${n}` : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" hint={preview ? `Получится: ${preview}` : undefined} error={form.of('prefix')}>
        <Input type="text" value={prefix} maxLength={30} placeholder="PS" onChange={(e) => setPrefix(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="С номера" error={form.of('from')}>
          <NumberStepper value={from} onChange={setFrom} min={1} max={999} label="С номера" />
        </Field>
        <Field label="Сколько" error={form.of('count')}>
          <NumberStepper value={count} onChange={setCount} min={1} max={50} label="Сколько точек" />
        </Field>
      </div>
      <Field label="Зона" hint="Например, «VIP» или «Стандарт» — у зоны может быть свой тариф">
        <Input type="text" value={zone} maxLength={30} list="station-zones-bulk" placeholder="Без зоны" onChange={(e) => setZone(e.target.value)} />
      </Field>
      <datalist id="station-zones-bulk">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      <Field label="Значок">
        <Segmented block value={icon} onChange={setIcon} options={STATION_ICONS.map((i) => ({ value: i, label: <Icon name={i} size={20} /> }))} />
      </Field>
      <Field label="Тариф, сум/час *" error={form.of('hourlyRate')}>
        <MoneyInput value={rate} onChange={setRate} />
      </Field>
      <Field label="Характеристики">
        <Input type="text" value={specs} maxLength={120} placeholder={icon === 'billiard' ? 'Русский, 12 футов' : icon === 'vr' ? 'Quest 3, зона 2×2 м' : 'PS 5, 2 джойстика, 65"'} onChange={(e) => setSpecs(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/** Управление точками — только здесь; на рабочих экранах карточка открывает сессию */
export default function StationsTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const data = usePolling(() => stationsApi.listStations<Station[]>(), 0);
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [edit, setEdit] = useState<Station | 'new' | null>(null);
  const [bulk, setBulk] = useState(false);
  const zones = [...new Set((data.data ?? []).map((x) => x.zone).filter(Boolean))];
  const manage = can('stations.manage');
  const all = data.data ?? [];
  // Точки по зонам: на компьютере — сетка карточек под заголовком зоны
  const groups = [...new Set(all.map((x) => x.zone || ''))].map((z) => ({ zone: z, items: all.filter((x) => (x.zone || '') === z) }));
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
            if (r) data.refresh();
          },
        },
      ]}
    />
  );
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-heading text-[15px] font-bold">Точки клуба</div>
          <div className="text-muted-foreground text-[13px]">
            {all.length} {plural(all.length, 'точка', 'точки', 'точек')}
            {groups.filter((g) => g.zone).length > 0 && ` · ${groups.filter((g) => g.zone).length} ${plural(groups.filter((g) => g.zone).length, 'зона', 'зоны', 'зон')}`}
          </div>
        </div>
        {manage && (
          <div className="flex flex-none gap-2 max-[600px]:w-full [&>*]:max-[600px]:flex-1">
            <Button tone="secondary" icon="plus" onClick={() => setBulk(true)}>
              Несколько
            </Button>
            <Button tone="primary" icon="plus" onClick={() => setEdit('new')}>
              Добавить точку
            </Button>
          </div>
        )}
      </div>
      {data.loading && !data.data ? (
        <Skeleton lines={5} />
      ) : all.length === 0 ? (
        <EmptyState icon="grid" title="Точек нет" text="Добавьте столы и приставки — потом их можно расставить на плане зала." />
      ) : desktop ? (
        // Компьютер: одна таблица по зонам — все точки на одном экране
        <DataTable
          caption="Точки клуба"
          rows={[...all].sort((a, b) => (a.zone || '').localeCompare(b.zone || '') || a.name.localeCompare(b.name))}
          rowKey={(s) => s.id}
          onOpen={manage ? (s) => setEdit(s) : undefined}
          rowClass={(s) => (!s.isActive ? '[&>td]:opacity-55' : '')}
          columns={[
            {
              key: 'n',
              title: 'Точка',
              render: (s) => (
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className={cn(stIcon, 'size-8 flex-none bg-surface-2 text-primary')}><Icon name={stationIcon(s.icon)} size={16} /></span>
                  <span className="flex min-w-0 flex-col">
                    <b className="truncate">{s.name}</b>
                    {s.specs && <small className="truncate text-[12px] text-muted-foreground">{s.specs}</small>}
                  </span>
                </span>
              ),
            },
            { key: 'z', title: 'Зона', width: '160px', render: (s) => (s.zone ? s.zone : <span className="text-faint">без зоны</span>) },
            { key: 'r', title: 'Цена в час', align: 'right', width: '140px', render: (s) => <b className="whitespace-nowrap tabular-nums">{formatUZS(s.hourlyRate)}</b> },
            { key: 'g', title: 'Тариф', width: '170px', render: (s) => (s.groupEnabled && s.groupRate ? <Badge tone="info">3+ чел.: {formatUZS(s.groupRate)}</Badge> : <span className="text-faint">один тариф</span>) },
            { key: 's', title: 'Состояние', width: '120px', render: (s) => (s.activeSession ? <Badge tone="success">занята</Badge> : !s.isActive ? <Badge tone="danger">выключена</Badge> : <Badge>свободна</Badge>) },
            ...(manage ? [{ key: 'm', title: '', width: '52px', align: 'right' as const, render: (s: Station) => <span onClick={(e) => e.stopPropagation()}>{menu(s)}</span> }] : []),
          ]}
        />
      ) : (
        groups.map((g) => (
          <section key={g.zone} className="flex flex-col gap-2.5">
            {groups.length > 1 && (
              <div className="flex items-baseline gap-2 text-[12.5px] font-extrabold uppercase tracking-[0.05em] text-muted-foreground">
                {g.zone || 'Без зоны'} <span className="text-faint">{g.items.length}</span>
              </div>
            )}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
              {g.items.map((s) => (
                <Card className={cn('m-0 flex min-w-0 flex-col gap-3 p-[14px]', !s.isActive && 'opacity-60')} key={s.id}>
                  <div className="flex min-w-0 items-start gap-2.5 [&_[data-slot=icon-button]]:mt-[-6px] [&_[data-slot=icon-button]]:mr-[-6px]">
                    <span className={cn(stIcon, 'flex-none bg-surface-2 text-primary')}><Icon name={stationIcon(s.icon)} size={24} /></span>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <b title={s.name} className="line-clamp-2 text-ellipsis text-[15px] leading-[1.3]">{s.name}</b>
                      <span className="text-muted-foreground text-[12.5px]">{s.zone || 'без зоны'}</span>
                      {s.specs && <span className="truncate text-[12.5px] text-muted-foreground" title={s.specs}>{s.specs}</span>}
                    </div>
                    {manage && menu(s)}
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="tabular-nums font-mono text-[20px] font-bold">{formatUZS(s.hourlyRate)}</span>
                    <small className="text-[13px] text-muted-foreground">в час</small>
                  </div>
                  <div className="flex min-h-6 flex-wrap items-center justify-between gap-1.5 text-[12.5px]">
                    {s.groupEnabled && s.groupRate ? <Badge tone="info">3+ чел.: {formatUZS(s.groupRate)}</Badge> : <span className="text-faint">один тариф</span>}
                    {s.activeSession ? <Badge tone="success">занята</Badge> : !s.isActive ? <Badge tone="danger">выключена</Badge> : <Badge>свободна</Badge>}
                  </div>
                  {manage && (
                    <Button tone="secondary" size="sm" icon="edit" block onClick={() => setEdit(s)}>
                      Изменить
                    </Button>
                  )}
                </Card>
              ))}
            </div>
          </section>
        ))
      )}
      {bulk && <BulkSheet zones={zones} onClose={() => setBulk(false)} onDone={() => { setBulk(false); data.refresh(); }} />}
      {edit && <StationSheet st={edit === 'new' ? null : edit} zones={zones} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
    </div>
  );
}
