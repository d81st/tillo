/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS } from '../../../../shared/format';
import { intRange, money, required } from '../../../../shared/validate';
import { useAuth } from '../../../../solid/shared/auth';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Card, Input, NativeSelect } from '../../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, Field, Menu, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, sectionTitle, useAction, useFormError } from '../../../../solid/shared/ui';
import { hoursText } from '../memberships.model';
import type { MembershipPlan } from '../memberships.types';
import * as membershipsApi from '../memberships.api';

function PlanSheet(props: { plan: MembershipPlan | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const plan = props.plan;
  const { run, pending } = useAction();
  const [name, setName] = createSignal(plan?.name ?? '');
  const [hours, setHours] = createSignal(String(plan ? plan.minutes / 60 : 10));
  const [price, setPrice] = createSignal<number | null>(plan?.price ?? null);
  const [limited, setLimited] = createSignal(plan ? plan.validDays !== null : true);
  const [days, setDays] = createSignal(String(plan?.validDays ?? 30));
  const [zone, setZone] = createSignal(plan?.zone ?? '');
  const [active, setActive] = createSignal(plan?.isActive ?? true);
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название')],
    ['minutes', intRange(hours(), 1, 1000, 'Часов — от 1 до 1000')],
    ['price', money(price(), 'Укажите цену', 0)],
    ['validDays', limited() && intRange(days(), 1, 3650, 'Срок — от 1 до 3650 дней')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = { name: name().trim(), minutes: Number(hours()) * 60, price: price() ?? 0, validDays: limited() ? Number(days()) : null, zone: zone(), isActive: active(), sortOrder: plan?.sortOrder ?? 0 };
    const r = await run(() => membershipsApi.savePlan(plan?.id, body), { success: plan ? 'Абонемент сохранён' : 'Абонемент добавлен', onError: form.handle });
    if (r) props.onDone();
  }
  const perHour = () => (price() && Number(hours()) > 0 ? Math.round(price()! / Number(hours())) : null);
  return (
    <Sheet title={plan ? plan.name : 'Новый абонемент'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={plan ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} placeholder="10 часов PlayStation" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Часов в абонементе *" error={form.of('minutes')}>
        <NumberStepper value={hours()} onChange={setHours} min={1} max={1000} suffix="ч" label="Часов в абонементе" />
      </Field>
      <Field label="Цена *" error={form.of('price')} hint={perHour() ? `${formatUZS(perHour()!)} за час` : undefined}>
        <MoneyInput value={price()} onChange={setPrice} />
      </Field>
      <Switch checked={limited()} onChange={setLimited} label="Ограничить срок" description="Неиспользованные часы сгорают после срока" />
      <Show when={limited()}>
        <Field label="Действует, дней" error={form.of('validDays')}>
          <NumberStepper value={days()} onChange={setDays} min={1} max={3650} step={5} suffix="дн" label="Срок действия" />
        </Field>
      </Show>
      <Show when={props.zones.length > 0}>
        <Field label="Где действует" hint="Например, только PlayStation — на бильярде абонемент не примут">
          <NativeSelect value={zone()} onChange={(e) => setZone(e.currentTarget.value)}>
            <option value="">Все точки</option>
            <For each={props.zones}>{(z) => <option value={z}>Только «{z}»</option>}</For>
          </NativeSelect>
        </Field>
      </Show>
      <Switch checked={active()} onChange={setActive} label="Продаётся" description="Выключенный не предлагается при продаже; проданные действуют дальше" />
    </Sheet>
  );
}

/** Тарифы абонементов в настройках (как MembershipPlansCard.tsx): 10 часов за 250 000 и т. п. Живые данные (тема memberships) */
export default function MembershipPlansCard(props: { zones: string[] }) {
  const { can } = useAuth();
  const manage = () => can('stations.manage');
  const plans = createLiveQuery({ fetch: () => membershipsApi.listPlans<MembershipPlan[]>(), topics: ['memberships'] });
  const [edit, setEdit] = createSignal<MembershipPlan | 'new' | null>(null);
  return (
    <Card as="section" class="flex flex-col gap-2.5">
      <div class={cn(sectionTitle, 'm-0')}>
        <Icon name="wallet" size={20} /> Абонементы
        <span class="flex-1" />
        <Show when={manage()}>
          <Button tone="secondary" size="sm" icon="plus" onClick={() => setEdit('new')}>
            Абонемент
          </Button>
        </Show>
      </div>
      <Show when={!(plans.loading() && !plans.data())} fallback={<Skeleton lines={2} />}>
        <Show when={(plans.data() ?? []).length > 0} fallback={<EmptyState icon="wallet" title="Абонементов нет" text="Например, «10 часов» за 250 000 на 30 дней: клиент платит сразу и тратит часы частями." />}>
          <div class={cardList}>
            <For each={plans.data() ?? []}>
              {(p) => (
                <div {...cardItem()} style={{ opacity: p.isActive ? 1 : 0.55 }}>
                  <div class={itemMain}>
                    <div class={itemTitle}>{p.name}</div>
                    <div class={itemSub}>
                      {hoursText(p.minutes)} · {p.validDays ? `${p.validDays} дн.` : 'бессрочно'} · {p.zone ? `зона «${p.zone}»` : 'все точки'}
                    </div>
                  </div>
                  <div class={itemSide}>
                    <b class="tabular-nums">{formatUZS(p.price)}</b>
                    <Show when={!p.isActive}>
                      <Badge>не продаётся</Badge>
                    </Show>
                  </div>
                  <Show when={manage()}>
                    <Menu label={p.name} items={[{ label: 'Изменить', icon: 'edit', onClick: () => setEdit(p) }]} />
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={edit()}>
        {(e) => (
          <PlanSheet
            plan={e() === 'new' ? null : (e() as MembershipPlan)}
            zones={props.zones}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              void plans.refresh();
            }}
          />
        )}
      </Show>
    </Card>
  );
}
