import { useState } from 'react';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatDuration, formatUZS, plural } from '../../../shared/format';
import { Badge, Button, EmptyState, Field, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '../../../shared/ui/index';
import type { SalonService } from '../../../shared/types';
import { intRange, money, required } from '../../../shared/validate';
import { Input } from '@/components/ui/input';
import OnlineBookingCard from '../../salon/ui/OnlineBookingCard';

function ServiceSheet({ s, categories, onClose, onDone }: { s: SalonService | null; categories: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(s?.name ?? '');
  const [category, setCategory] = useState(s?.category ?? '');
  const [price, setPrice] = useState<number | null>(s?.price ?? null);
  const [duration, setDuration] = useState(String(s?.durationMin ?? 30));
  const [ownPct, setOwnPct] = useState(s?.commissionPct !== null && s?.commissionPct !== undefined);
  const [pct, setPct] = useState(String(s?.commissionPct ?? 40));
  const [active, setActive] = useState(s?.isActive ?? true);
  const form = useFormError([
    ['name', required(name, 'Укажите название услуги')],
    ['price', money(price, 'Укажите цену — можно 0', 0)],
    ['durationMin', intRange(duration, 5, 600, 'Длительность — от 5 до 600 минут')],
    ['commissionPct', ownPct && intRange(pct, 0, 100, 'Процент — от 0 до 100')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name.trim(),
      category: category.trim(),
      price: price ?? 0,
      durationMin: Number(duration),
      commissionPct: ownPct ? Number(pct) : null,
      isActive: active,
      sortOrder: s?.sortOrder ?? 0,
    };
    const r = await run(() => api(s ? `/api/salon/services/${s.id}` : '/api/salon/services', { method: s ? 'PUT' : 'POST', body }), {
      success: s ? 'Услуга сохранена' : 'Услуга добавлена',
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet title={s ? s.name : 'Новая услуга'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={s ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={80} placeholder="Мужская стрижка" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Категория" hint="Необязательно: «Стрижки», «Борода», «Окрашивание» — услуги группируются при записи">
        <Input type="text" value={category} maxLength={40} list="service-categories" placeholder="Без категории" onChange={(e) => setCategory(e.target.value)} />
      </Field>
      <datalist id="service-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <Field label="Цена *" error={form.of('price')}>
        <MoneyInput value={price} onChange={setPrice} />
      </Field>
      <Field label="Длительность *" error={form.of('durationMin')} hint="По ней считается конец записи: стрижка 30 мин + борода 20 мин = запись на 50 мин">
        <NumberStepper value={duration} onChange={setDuration} min={5} max={600} step={5} suffix="мин" label="Длительность" />
      </Field>
      <Switch checked={ownPct} onChange={setOwnPct} label="Свой процент мастеру" description="Выключено — мастер получает свой обычный процент (задаётся в «Сотрудниках»)" />
      {ownPct && (
        <Field label="Процент мастеру за эту услугу" error={form.of('commissionPct')}>
          <NumberStepper value={pct} onChange={setPct} min={0} max={100} step={5} suffix="%" label="Процент мастеру" />
        </Field>
      )}
      <Switch checked={active} onChange={setActive} label="Услуга доступна" description="Скрытые услуги не предлагаются при записи, история сохраняется" />
    </Sheet>
  );
}

/** Справочник услуг салона: цена, длительность, процент мастеру */
export default function ServicesTab() {
  const { can } = useAuth();
  const data = usePolling(() => api<SalonService[]>('/api/salon/services'), 0);
  const [edit, setEdit] = useState<SalonService | 'new' | null>(null);
  const all = data.data ?? [];
  const categories = [...new Set(all.map((s) => s.category).filter(Boolean))];
  const manage = can('services.manage');
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-heading text-[15px] font-bold">Услуги салона</div>
          <div className="text-[13px] text-muted-foreground">
            {all.length} {plural(all.length, 'услуга', 'услуги', 'услуг')}
          </div>
        </div>
        {manage && (
          <Button tone="primary" icon="plus" className="flex-none max-[600px]:w-full" onClick={() => setEdit('new')}>
            Добавить услугу
          </Button>
        )}
      </div>
      {data.loading && !data.data ? (
        <Skeleton lines={5} />
      ) : all.length === 0 ? (
        <EmptyState icon="scissors" title="Услуг пока нет" text="Добавьте услуги с ценой и длительностью — их выбирают при записи клиента." />
      ) : (
        <div className={cardList}>
          {all.map((s) => (
            <button key={s.id} type="button" {...cardItem({ button: true })} onClick={() => manage && setEdit(s)} disabled={!manage}>
              <div className={itemMain}>
                <div className={itemTitle}>{s.name}</div>
                <div className={itemSub}>
                  {s.category ? `${s.category} · ` : ''}
                  {formatDuration(s.durationMin)}
                  {s.commissionPct !== null ? ` · мастеру ${s.commissionPct}%` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(s.price)}</b>
                {!s.isActive && <Badge tone="danger">скрыта</Badge>}
              </div>
            </button>
          ))}
        </div>
      )}
      <div className="mt-3">
        <OnlineBookingCard />
      </div>
      {edit && <ServiceSheet s={edit === 'new' ? null : edit} categories={categories} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
    </div>
  );
}
