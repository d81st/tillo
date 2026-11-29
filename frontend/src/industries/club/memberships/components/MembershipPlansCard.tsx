import { useState } from 'react';
import { useAuth } from '../../../../shared/auth';
import { formatUZS } from '../../../../shared/format';
import { usePolling } from '../../../../shared/hooks';
import { Icon } from '../../../../shared/icons';
import { Badge, Button, EmptyState, Field, Menu, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, sectionTitle, useAction, useFormError } from '../../../../shared/ui';
import { intRange, money, required } from '../../../../shared/validate';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { hoursText } from '../memberships.model';
import type { MembershipPlan } from '../memberships.types';
import * as membershipsApi from '../memberships.api';

function PlanSheet({ plan, zones, onClose, onDone }: { plan: MembershipPlan | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(plan?.name ?? '');
  const [hours, setHours] = useState(String(plan ? plan.minutes / 60 : 10));
  const [price, setPrice] = useState<number | null>(plan?.price ?? null);
  const [limited, setLimited] = useState(plan ? plan.validDays !== null : true);
  const [days, setDays] = useState(String(plan?.validDays ?? 30));
  const [zone, setZone] = useState(plan?.zone ?? '');
  const [active, setActive] = useState(plan?.isActive ?? true);
  const form = useFormError([
    ['name', required(name, 'Укажите название')],
    ['minutes', intRange(hours, 1, 1000, 'Часов — от 1 до 1000')],
    ['price', money(price, 'Укажите цену', 0)],
    ['validDays', limited && intRange(days, 1, 3650, 'Срок — от 1 до 3650 дней')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = { name: name.trim(), minutes: Number(hours) * 60, price: price ?? 0, validDays: limited ? Number(days) : null, zone, isActive: active, sortOrder: plan?.sortOrder ?? 0 };
    const r = await run(() => membershipsApi.savePlan(plan?.id, body), { success: plan ? 'Абонемент сохранён' : 'Абонемент добавлен', onError: form.handle });
    if (r) onDone();
  }
  const perHour = price && Number(hours) > 0 ? Math.round(price / Number(hours)) : null;
  return (
    <Sheet title={plan ? plan.name : 'Новый абонемент'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={plan ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={60} placeholder="10 часов PlayStation" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Часов в абонементе *" error={form.of('minutes')}>
        <NumberStepper value={hours} onChange={setHours} min={1} max={1000} suffix="ч" label="Часов в абонементе" />
      </Field>
      <Field label="Цена *" error={form.of('price')} hint={perHour ? `${formatUZS(perHour)} за час` : undefined}>
        <MoneyInput value={price} onChange={setPrice} />
      </Field>
      <Switch checked={limited} onChange={setLimited} label="Ограничить срок" description="Неиспользованные часы сгорают после срока" />
      {limited && (
        <Field label="Действует, дней" error={form.of('validDays')}>
          <NumberStepper value={days} onChange={setDays} min={1} max={3650} step={5} suffix="дн" label="Срок действия" />
        </Field>
      )}
      {zones.length > 0 && (
        <Field label="Где действует" hint="Например, только PlayStation — на бильярде абонемент не примут">
          <NativeSelect value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="">Все точки</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                Только «{z}»
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <Switch checked={active} onChange={setActive} label="Продаётся" description="Выключенный не предлагается при продаже; проданные действуют дальше" />
    </Sheet>
  );
}

/** Тарифы абонементов в настройках: 10 часов за 250 000 и т. п. */
export default function MembershipPlansCard({ zones }: { zones: string[] }) {
  const { can } = useAuth();
  const manage = can('stations.manage');
  const plans = usePolling(() => membershipsApi.listPlans<MembershipPlan[]>(), 0);
  const [edit, setEdit] = useState<MembershipPlan | 'new' | null>(null);
  return (
    <Card asChild className="flex flex-col gap-2.5">
      <section>
        <div className={cn(sectionTitle, 'm-0')}>
          <Icon name="wallet" size={20} /> Абонементы
          <span className="flex-1" />
          {manage && (
            <Button tone="secondary" size="sm" icon="plus" onClick={() => setEdit('new')}>
              Абонемент
            </Button>
          )}
        </div>
        {plans.loading && !plans.data ? (
          <Skeleton lines={2} />
        ) : (plans.data ?? []).length === 0 ? (
          <EmptyState icon="wallet" title="Абонементов нет" text="Например, «10 часов» за 250 000 на 30 дней: клиент платит сразу и тратит часы частями." />
        ) : (
          <div className={cardList}>
            {(plans.data ?? []).map((p) => (
              <div {...cardItem()} key={p.id} style={{ opacity: p.isActive ? 1 : 0.55 }}>
                <div className={itemMain}>
                  <div className={itemTitle}>{p.name}</div>
                  <div className={itemSub}>
                    {hoursText(p.minutes)} · {p.validDays ? `${p.validDays} дн.` : 'бессрочно'} · {p.zone ? `зона «${p.zone}»` : 'все точки'}
                  </div>
                </div>
                <div className={itemSide}>
                  <b className="tabular-nums">{formatUZS(p.price)}</b>
                  {!p.isActive && <Badge>не продаётся</Badge>}
                </div>
                {manage && <Menu label={p.name} items={[{ label: 'Изменить', icon: 'edit', onClick: () => setEdit(p) }]} />}
              </div>
            ))}
          </div>
        )}
        {edit && (
          <PlanSheet
            plan={edit === 'new' ? null : edit}
            zones={zones}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              plans.refresh();
            }}
          />
        )}
      </section>
    </Card>
  );
}
