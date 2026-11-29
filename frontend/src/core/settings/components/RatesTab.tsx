import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatDuration, formatUZS } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Badge, Button, DurationStepper, EmptyState, Field, Menu, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError, sectionTitle } from '../../../shared/ui';
import type { Package, RatePlan } from '../settings.types';
import type { Station } from '../../../industries/club/stations';
import { intRange, money, required, time } from '../../../shared/validate';
import { cn } from '@/lib/utils';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import TimePicker from '../../../shared/TimePicker';
import * as settingsApi from '../settings.api';
import { stationsApi } from '../../../industries/club/stations';
import { MembershipPlansCard } from '../../../industries/club/memberships';

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/** Выбор зоны для тарифа или пакета: «Все точки» или одна из зон, заданных у точек */
function ZoneSelect({ zones, value, onChange }: { zones: string[]; value: string; onChange: (v: string) => void }) {
  const options = value && !zones.includes(value) ? [...zones, value] : zones;
  return (
    <NativeSelect value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Все точки</option>
      {options.map((z) => (
        <option key={z} value={z}>
          Зона «{z}»
        </option>
      ))}
    </NativeSelect>
  );
}

function daysLabel(mask: number) {
  if (mask === 127) return 'каждый день';
  if (mask === 96) return 'выходные';
  if (mask === 31) return 'будни';
  return DAYS.filter((_, i) => mask & (1 << i)).join(', ');
}

function PlanSheet({ plan, zones, onClose, onDone }: { plan: RatePlan | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(plan?.name ?? 'Ночной');
  const [zone, setZone] = useState(plan?.zone ?? '');
  const [startsAt, setStartsAt] = useState(plan?.startsAt ?? '22:00');
  const [endsAt, setEndsAt] = useState(plan?.endsAt ?? '08:00');
  const [mask, setMask] = useState(plan?.daysMask ?? 127);
  const [rate, setRate] = useState<number | null>(plan?.hourlyRate ?? null);
  const [priority, setPriority] = useState(String(plan?.priority ?? 0));
  const [active, setActive] = useState(plan?.isActive ?? true);
  const form = useFormError([
    ['name', required(name, 'Укажите название тарифа')],
    ['startsAt', time(startsAt, 'Укажите время начала')],
    ['endsAt', time(endsAt, 'Укажите время конца') || (endsAt === startsAt && 'Начало и конец совпадают')],
    ['daysMask', mask === 0 && 'Выберите хотя бы один день недели'],
    ['hourlyRate', money(rate, 'Укажите тариф за час — можно 0', 0)],
    ['priority', intRange(priority, -100, 100, 'Приоритет — целое число от −100 до 100', { optional: true })],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = { name: name.trim(), zone: zone || null, stationId: null, startsAt, endsAt, daysMask: mask, hourlyRate: rate ?? 0, priority: Number(priority) || 0, isActive: active };
    const r = await run(() => settingsApi.saveRatePlan(plan?.id, body), { success: 'Тариф сохранён', onError: form.handle });
    if (r) onDone();
  }
  return (
    <Sheet title={plan ? 'Тарифный план' : 'Новый тарифный план'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={plan ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Для точек">
        <ZoneSelect zones={zones} value={zone} onChange={setZone} />
      </Field>
      <div className={formRow}>
        <Field label="С" error={form.of('startsAt')}><TimePicker value={startsAt} onChange={setStartsAt} /></Field>
        <Field label="До" error={form.of('endsAt')} hint={endsAt <= startsAt ? 'через полночь' : undefined}><TimePicker value={endsAt} onChange={setEndsAt} /></Field>
      </div>
      <Field label="Дни недели" error={form.of('daysMask')} hint="День недели — по времени старта сессии">
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map((d, i) => (
            <button key={d} type="button" className={`h-10 w-[42px] rounded-[10px] border text-[13px] font-semibold ${mask & (1 << i) ? 'border-primary bg-primary text-white' : 'border-border bg-surface-2'}`} onClick={() => setMask(mask ^ (1 << i))}>{d}</button>
          ))}
        </div>
      </Field>
      <Field label="Тариф, сум/час *" error={form.of('hourlyRate')}><MoneyInput value={rate} onChange={setRate} /></Field>
      <Field label="Приоритет" hint="Если окна пересекаются — выигрывает больший" error={form.of('priority')}><NumberStepper value={priority} onChange={setPriority} min={-100} max={100} label="Приоритет" /></Field>
      <Switch checked={active} onChange={setActive} label="Действует" />
      <div className="text-muted-foreground" style={{ fontSize: 13 }}>Тариф фиксируется в сессии на момент старта. Групповой тариф точки важнее плана.</div>
    </Sheet>
  );
}

function PackageSheet({ pkg, zones, onClose, onDone }: { pkg: Package | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(pkg?.name ?? '');
  const [zone, setZone] = useState(pkg?.zone ?? '');
  const [kind, setKind] = useState<'duration' | 'until'>(pkg?.kind ?? 'duration');
  const [minutes, setMinutes] = useState(String(pkg?.minutes ?? 180));
  const [untilTime, setUntilTime] = useState(pkg?.untilTime ?? '08:00');
  const [price, setPrice] = useState<number | null>(pkg?.price ?? null);
  const [windowOn, setWindowOn] = useState(!!pkg?.availableFrom);
  const [from, setFrom] = useState(pkg?.availableFrom ?? '22:00');
  const [to, setTo] = useState(pkg?.availableTo ?? '02:00');
  const [active, setActive] = useState(pkg?.isActive ?? true);
  const form = useFormError([
    ['name', required(name, 'Укажите название пакета')],
    ['minutes', kind === 'duration' && intRange(minutes, 5, 1440, 'Длительность — от 5 минут до 24 часов')],
    ['untilTime', kind === 'until' && time(untilTime, 'Укажите время окончания')],
    ['price', money(price, 'Укажите цену пакета — можно 0', 0)],
    ['availableFrom', windowOn && (time(from, 'Укажите время') || (from === to && 'Начало и конец совпадают'))],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name.trim(),
      zone: zone || null,
      kind,
      minutes: kind === 'duration' ? Number(minutes) || null : null,
      untilTime: kind === 'until' ? untilTime : null,
      price: price ?? 0,
      availableFrom: windowOn ? from : null,
      availableTo: windowOn ? to : null,
      isActive: active,
      sortOrder: pkg?.sortOrder ?? 0,
    };
    const r = await run(() => settingsApi.savePackage(pkg?.id, body), { success: 'Пакет сохранён', onError: form.handle });
    if (r) onDone();
  }
  return (
    <Sheet title={pkg ? 'Пакет' : 'Новый пакет'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={pkg ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}><Input type="text" value={name} maxLength={60} placeholder="Ночь 22:00–08:00" onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Для точек"><ZoneSelect zones={zones} value={zone} onChange={setZone} /></Field>
      <Field label="Длительность">
        <Segmented block value={kind} onChange={setKind} options={[{ value: 'duration', label: 'Фиксированная' }, { value: 'until', label: 'До времени' }]} />
      </Field>
      {kind === 'duration' ? (
        <Field label="Сколько времени *" error={form.of('minutes')}><DurationStepper value={Number(minutes) || null} onChange={(v) => setMinutes(String(v))} min={15} max={1440} step={15} /></Field>
      ) : (
        <Field label="До *" error={form.of('untilTime')} hint="Таймер идёт до этого времени"><TimePicker value={untilTime} onChange={setUntilTime} /></Field>
      )}
      <Field label="Цена *" error={form.of('price')}><MoneyInput value={price} onChange={setPrice} /></Field>
      <Switch checked={windowOn} onChange={setWindowOn} label="Продаётся только в определённые часы" />
      {windowOn && (
        <div className={formRow}>
          <Field label="С" error={form.of('availableFrom')}><TimePicker value={from} onChange={setFrom} /></Field>
          <Field label="До"><TimePicker value={to} onChange={setTo} /></Field>
        </div>
      )}
      <Switch checked={active} onChange={setActive} label="Активен" />
    </Sheet>
  );
}

export default function RatesTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const plans = usePolling(() => settingsApi.listRatePlans<RatePlan[]>(), 0);
  const pkgs = usePolling(() => settingsApi.listPackages<Package[]>(), 0);
  const stations = usePolling(() => stationsApi.listStations<Station[]>(), 0);
  const zones = [...new Set((stations.data ?? []).map((x) => x.zone).filter(Boolean))];
  const [planEdit, setPlanEdit] = useState<RatePlan | 'new' | null>(null);
  const [pkgEdit, setPkgEdit] = useState<Package | 'new' | null>(null);
  const manage = can('stations.manage');

  const del = async (what: string, remove: () => Promise<unknown>, reload: () => void) => {
    const c = await confirm({ title: `Удалить ${what}?`, message: 'Если он уже использовался в сессиях, он будет выключен.', confirmText: 'Удалить', danger: true });
    if (!c.ok) return;
    const r = await run(remove, { success: 'Удалено' });
    if (r) reload();
  };

  return (
    <div className="flex flex-col gap-[14px] lg:grid lg:grid-cols-2 lg:items-start">
      <Card asChild className="flex flex-col gap-2.5"><section>
      <div className={cn(sectionTitle, 'm-0')}>
        <Icon name="clock" size={20} /> Тарифы по времени суток
        <span className="flex-1" />
        {manage && <Button tone="secondary" size="sm" icon="plus" onClick={() => setPlanEdit('new')}>План</Button>}
      </div>
      {plans.loading && !plans.data ? (
        <Skeleton lines={3} />
      ) : (plans.data ?? []).length === 0 ? (
        <EmptyState icon="clock" title="Тарифных планов нет" text="Например, «Ночной» 22:00–08:00 или «Выходные» — тариф подставится автоматически при старте." />
      ) : (
        <div className={cardList}>
          {(plans.data ?? []).map((p) => (
            <div {...cardItem()} key={p.id} style={{ opacity: p.isActive ? 1 : 0.55 }}>
              <div className={itemMain}>
                <div className={itemTitle}>{p.name}</div>
                <div className={itemSub}>{p.startsAt}–{p.endsAt} · {daysLabel(p.daysMask)} · {p.zone ? `зона «${p.zone}»` : 'все точки'}</div>
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(p.hourlyRate)}/ч</b>
                {!p.isActive && <Badge>выключен</Badge>}
              </div>
              {manage && <Menu label={p.name} items={[{ label: 'Изменить', icon: 'edit', onClick: () => setPlanEdit(p) }, { label: 'Удалить', icon: 'trash', danger: true, onClick: () => del('тарифный план', () => settingsApi.removeRatePlan(p.id), plans.refresh) }]} />}
            </div>
          ))}
        </div>
      )}

      </section></Card>
      <Card asChild className="flex flex-col gap-2.5"><section>
      <div className={cn(sectionTitle, 'm-0')}>
        <Icon name="gift" size={20} /> Пакеты
        <span className="flex-1" />
        {manage && <Button tone="secondary" size="sm" icon="plus" onClick={() => setPkgEdit('new')}>Пакет</Button>}
      </div>
      {pkgs.loading && !pkgs.data ? (
        <Skeleton lines={3} />
      ) : (pkgs.data ?? []).length === 0 ? (
        <EmptyState icon="gift" title="Пакетов нет" text="«1 час», «3 часа», «Ночь до 08:00» — фиксированная цена, таймер идёт от пакета." />
      ) : (
        <div className={cardList}>
          {(pkgs.data ?? []).map((p) => (
            <div {...cardItem()} key={p.id} style={{ opacity: p.isActive ? 1 : 0.55 }}>
              <div className={itemMain}>
                <div className={itemTitle}>{p.name}</div>
                <div className={itemSub}>
                  {p.kind === 'until' ? `до ${p.untilTime}` : formatDuration(p.minutes ?? 0)} · {p.zone ? `зона «${p.zone}»` : 'все точки'}
                  {p.availableFrom ? ` · продаётся ${p.availableFrom}–${p.availableTo}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(p.price)}</b>
                {!p.isActive && <Badge>выключен</Badge>}
              </div>
              {manage && <Menu label={p.name} items={[{ label: 'Изменить', icon: 'edit', onClick: () => setPkgEdit(p) }, { label: 'Удалить', icon: 'trash', danger: true, onClick: () => del('пакет', () => settingsApi.removePackage(p.id), pkgs.refresh) }]} />}
            </div>
          ))}
        </div>
      )}
      </section></Card>
      <MembershipPlansCard zones={zones} />
      {planEdit && <PlanSheet plan={planEdit === 'new' ? null : planEdit} zones={zones} onClose={() => setPlanEdit(null)} onDone={() => { setPlanEdit(null); plans.refresh(); }} />}
      {pkgEdit && <PackageSheet pkg={pkgEdit === 'new' ? null : pkgEdit} zones={zones} onClose={() => setPkgEdit(null)} onDone={() => { setPkgEdit(null); pkgs.refresh(); }} />}
    </div>
  );
}
