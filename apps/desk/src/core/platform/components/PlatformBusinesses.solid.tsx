import { createSignal, For, Match, Show, Switch } from 'solid-js';
import { INDUSTRIES, INDUSTRY_LABELS, sphereLabel } from '../../../shared/industry';
import { formatAgo, formatDate, formatPhone } from '../../../shared/format';
import { createMediaQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Badge, Button, Chips, EmptyState, Menu, SearchBox, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction, useConfirm, type MenuItem } from '../../../solid/shared/ui';
import DataTable from '../../../solid/shared/DataTable.solid';
import type { PlatformBusiness } from '../../account';
import type { Industry } from '../../../shared/types';
import { cn } from '@/lib/utils';
import type { Credentials } from './BusinessSheets.solid';
import ExtrasSheet from './ExtrasSheet.solid';
import { AccessSheet, PaymentSheet } from '../../billing/components/BusinessBillingSheets.solid';
import { STATE_LABELS, STATE_TONES, subscriptionLine } from '../../billing/billing.text';
import { rpc } from '../../../shared/rpc';

type Filter = 'all' | 'active' | 'blocked' | 'waiting' | 'trial' | 'ending' | 'self';

/** Подписка требует внимания: срок вышел или кончается в ближайшие дни */
const isEnding = (b: PlatformBusiness) =>
  b.subscription.state === 'grace' || b.subscription.state === 'expired' || (b.subscription.state === 'paid' && (b.subscription.daysLeft ?? 99) <= 5);

/** Срок подписки одной короткой строкой: «до 28.11.2026 · 7 дн.» */
function subscriptionShort(b: PlatformBusiness): string {
  const s = b.subscription;
  if (s.state === 'free') return '';
  const until = s.until ? formatDate(s.until) : '';
  if (s.state === 'expired') return until ? `с ${until}` : 'не оплачена';
  if (s.state === 'grace') return `вышел ${until} · ещё ${s.daysLeft} дн.`;
  return `до ${until} · ${s.daysLeft} дн.`;
}

const ago = (iso: string | null) => (iso ? formatAgo(Date.now() - new Date(iso).getTime()) : null);
const industryIcon = (i: Industry | undefined) => INDUSTRIES.find((x) => x.value === (i ?? 'game_club'))?.icon ?? 'grid';

function StatusBadges(props: { b: PlatformBusiness }) {
  return (
    <span class="flex flex-wrap gap-1.5">
      <Show when={props.b.status === 'blocked'} fallback={<Badge tone="success">работает</Badge>}>
        <Badge tone="danger">заблокирован</Badge>
      </Show>
      <Show when={props.b.owner?.mustChangePassword}>
        <Badge tone="warning">ждёт смены пароля</Badge>
      </Show>
      <Show when={props.b.signupSource === 'self'}>
        <Badge tone="info">сам зарегистрировался</Badge>
      </Show>
      <Show when={props.b.extras.includes('brand')}>
        <Badge tone="accent">фирменный стиль</Badge>
      </Show>
    </span>
  );
}

function SubscriptionCell(props: { b: PlatformBusiness }) {
  const s = () => props.b.subscription;
  return (
    <span class="min-w-0" title={subscriptionLine(s())}>
      <Badge tone={STATE_TONES[s().state]}>{STATE_LABELS[s().state]}</Badge>
      <Show when={s().state !== 'free'}>
        <small class="mt-0.5 block text-[12px] text-muted-foreground tabular-nums">
          {subscriptionShort(props.b)}
          {s().planName ? ` · ${s().planName}` : ''}
        </small>
      </Show>
    </span>
  );
}

/**
 * Бизнесы платформы: на компьютере — таблица с поиском и фильтрами, на телефоне — карточки.
 * Данные бизнеса (клиенты, деньги) администратору системы не видны — только владелец и состояние.
 */
export default function PlatformBusinesses(props: {
  businesses: PlatformBusiness[];
  onCreate: () => void;
  onRename: (b: PlatformBusiness) => void;
  onCredentials: (c: Credentials) => void;
  onChanged: () => void;
}) {
  const desktop = createMediaQuery('(min-width: 900px)');
  const confirm = useConfirm();
  const { run } = useAction();
  const [q, setQ] = createSignal('');
  const [filter, setFilter] = createSignal<Filter>('all');
  const [pay, setPay] = createSignal<PlatformBusiness | null>(null);
  const [extras, setExtras] = createSignal<PlatformBusiness | null>(null);
  const [access, setAccess] = createSignal<PlatformBusiness | null>(null);

  const count = (f: (b: PlatformBusiness) => boolean) => props.businesses.filter(f).length;
  const counts = () => ({
    active: count((b) => b.status === 'active'),
    blocked: count((b) => b.status === 'blocked'),
    waiting: count((b) => !!b.owner?.mustChangePassword),
    trial: count((b) => b.subscription.state === 'trial'),
    ending: count(isEnding),
    self: count((b) => b.signupSource === 'self'),
  });
  const shown = () => {
    const needle = q().trim().toLowerCase();
    const f = filter();
    return props.businesses.filter((b) => {
      if (f === 'active' && b.status !== 'active') return false;
      if (f === 'blocked' && b.status !== 'blocked') return false;
      if (f === 'waiting' && !b.owner?.mustChangePassword) return false;
      if (f === 'trial' && b.subscription.state !== 'trial') return false;
      if (f === 'ending' && !isEnding(b)) return false;
      if (f === 'self' && b.signupSource !== 'self') return false;
      if (!needle) return true;
      return [b.name, b.owner?.fullName, b.owner?.username, b.contactPhone, INDUSTRY_LABELS[b.industry ?? 'game_club'], sphereLabel(b.industry)].some((s) => s?.toLowerCase().includes(needle));
    });
  };

  const items = (b: PlatformBusiness): MenuItem[] => [
    { label: 'Принять оплату подписки', icon: 'wallet', onClick: () => setPay(b) },
    { label: 'Доступ без оплаты', icon: 'gift', onClick: () => setAccess(b) },
    { label: 'Услуги', icon: 'tag', onClick: () => setExtras(b) },
    { label: 'Переименовать', icon: 'edit', onClick: () => props.onRename(b) },
    {
      label: 'Сбросить пароль владельца',
      icon: 'lock',
      disabled: !b.owner,
      onClick: async () => {
        const ok = await confirm({
          title: `Сбросить пароль владельца «${b.name}»?`,
          message: 'Текущий пароль перестанет работать, владельца выкинет со всех устройств. Запись о сбросе появится в журнале бизнеса.',
          confirmText: 'Сбросить',
          danger: true,
        });
        if (!ok.ok) return;
        const r = await run(() => rpc.platform.resetOwnerPassword({ id: b.id }));
        if (r) {
          props.onCredentials({ title: 'Новый временный пароль', businessName: b.name, username: r.owner.username, tempPassword: r.owner.tempPassword });
          props.onChanged();
        }
      },
    },
    b.status === 'blocked'
      ? {
          label: 'Разблокировать',
          icon: 'check',
          onClick: async () => {
            const r = await run(() => rpc.platform.unblock({ id: b.id }), { success: 'Бизнес разблокирован' });
            if (r) props.onChanged();
          },
        }
      : {
          label: 'Заблокировать',
          icon: 'lock',
          danger: true,
          onClick: async () => {
            const ok = await confirm({
              title: `Заблокировать «${b.name}»?`,
              message: 'Сотрудники сразу потеряют доступ. Данные сохранятся — после разблокировки всё будет как раньше.',
              confirmText: 'Заблокировать',
              danger: true,
              reason: { label: 'Причина', placeholder: 'Не оплачено' },
            });
            if (!ok.ok) return;
            const r = await run(() => rpc.platform.block({ id: b.id, reason: ok.reason }), { success: 'Бизнес заблокирован' });
            if (r) props.onChanged();
          },
        },
  ];
  const actions = (b: PlatformBusiness) => <Menu label={b.name} items={items(b)} />;

  return (
    <section class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <SearchBox class="min-w-[220px] flex-1" placeholder="Название, владелец, логин или сфера" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Поиск бизнеса" />
        <Button tone="primary" icon="plus" onClick={() => props.onCreate()}>
          Зарегистрировать бизнес
        </Button>
      </div>
      <Chips
        scroll
        value={filter()}
        onChange={setFilter}
        options={[
          { value: 'all' as const, label: `Все · ${props.businesses.length}` },
          { value: 'active' as const, label: `Работают · ${counts().active}` },
          ...(counts().blocked ? [{ value: 'blocked' as const, label: `Заблокированы · ${counts().blocked}`, tone: 'danger' as const }] : []),
          ...(counts().waiting ? [{ value: 'waiting' as const, label: `Ждут смены пароля · ${counts().waiting}`, tone: 'warning' as const }] : []),
          ...(counts().ending ? [{ value: 'ending' as const, label: `Подписка кончается · ${counts().ending}`, tone: 'warning' as const }] : []),
          ...(counts().trial ? [{ value: 'trial' as const, label: `Пробный период · ${counts().trial}` }] : []),
          ...(counts().self ? [{ value: 'self' as const, label: `Сами зарегистрировались · ${counts().self}` }] : []),
        ]}
      />
      <Switch>
        <Match when={props.businesses.length === 0}>
          <EmptyState icon="grid" title="Бизнесов нет" text="Зарегистрируйте первый — система выдаст временный пароль владельцу." />
        </Match>
        <Match when={shown().length === 0}>
          <EmptyState icon="search" title="Ничего не нашлось" text="Измените поиск или фильтр." />
        </Match>
        <Match when={desktop()}>
          <DataTable
            rows={shown()}
            rowKey={(b) => b.id}
            caption="Бизнесы платформы"
            rowClass={(b) => (b.status === 'blocked' ? '[&>td]:opacity-70' : '')}
            columns={[
              {
                key: 'name',
                title: 'Бизнес',
                render: (b) => (
                  <span class="flex min-w-0 items-center gap-2.5">
                    <span class="grid size-9 shrink-0 place-items-center rounded-md bg-surface-2 text-muted-foreground">
                      <Icon name={industryIcon(b.industry)} size={20} />
                    </span>
                    <span class="min-w-0">
                      <b class="block truncate">{b.name}</b>
                      <small class="block truncate text-[12px] text-muted-foreground">
                        {sphereLabel(b.industry)} · {INDUSTRY_LABELS[b.industry ?? 'game_club']}
                      </small>
                    </span>
                  </span>
                ),
              },
              {
                key: 'owner',
                title: 'Владелец',
                width: '22%',
                render: (b) => (
                  <Show when={b.owner} fallback={<span class="text-faint">без владельца</span>}>
                    {(o) => (
                      <span class="min-w-0">
                        <span class="block truncate">{o().fullName}</span>
                        <small class="block truncate text-[12px] text-muted-foreground">
                          <span class="font-mono">{o().username}</span>
                          {b.contactPhone ? ` · ${formatPhone(b.contactPhone)}` : ''}
                        </small>
                      </span>
                    )}
                  </Show>
                ),
              },
              { key: 'staff', title: 'Сотрудников', width: '110px', align: 'right', render: (b) => <span class="tabular-nums">{b.staffCount}</span> },
              { key: 'status', title: 'Состояние', width: '200px', render: (b) => <StatusBadges b={b} /> },
              { key: 'subscription', title: 'Подписка', width: '230px', render: (b) => <SubscriptionCell b={b} /> },
              {
                key: 'seen',
                title: 'Владелец заходил',
                width: '150px',
                render: (b) => (b.owner?.lastSeenAt ? ago(b.owner.lastSeenAt) : <span class="text-faint">ещё не входил</span>),
              },
              { key: 'since', title: 'С', width: '110px', render: (b) => <span class="tabular-nums text-muted-foreground">{formatDate(b.createdAt)}</span> },
              { key: 'menu', title: '', width: '52px', align: 'right', render: actions },
            ]}
          />
        </Match>
        <Match when={!desktop()}>
          <div class={cn(cardList, cardListCols)}>
            <For each={shown()}>
              {(b) => (
                <div {...cardItem()} style={{ opacity: b.status === 'blocked' ? 0.7 : 1 }}>
                  <div class={itemMain}>
                    <div class={itemTitle}>{b.name}</div>
                    <div class={itemSub}>
                      {sphereLabel(b.industry)} · {INDUSTRY_LABELS[b.industry ?? 'game_club']} · сотрудников: {b.staffCount}
                    </div>
                    <div class={itemSub}>
                      {b.owner ? `${b.owner.fullName} · ${b.owner.username}` : 'без владельца'}
                      {b.contactPhone ? ` · ${formatPhone(b.contactPhone)}` : ''}
                    </div>
                    <div class="mt-1.5">
                      <StatusBadges b={b} />
                    </div>
                    <div class={cn(itemSub, 'mt-1')}>Подписка: {subscriptionLine(b.subscription).toLowerCase()}</div>
                    <div class={cn(itemSub, 'mt-1')}>
                      с {formatDate(b.createdAt)}
                      {b.owner?.lastSeenAt ? ` · владелец заходил ${ago(b.owner.lastSeenAt)}` : ' · владелец ещё не входил'}
                    </div>
                  </div>
                  {actions(b)}
                </div>
              )}
            </For>
          </div>
        </Match>
      </Switch>
      <Show when={pay()} keyed>
        {(b) => (
          <PaymentSheet
            business={b}
            onClose={() => setPay(null)}
            onSaved={() => {
              setPay(null);
              props.onChanged();
            }}
          />
        )}
      </Show>
      <Show when={extras()} keyed>
        {(b) => <ExtrasSheet business={b} onClose={() => setExtras(null)} onChanged={() => props.onChanged()} />}
      </Show>
      <Show when={access()} keyed>
        {(b) => (
          <AccessSheet
            business={b}
            onClose={() => setAccess(null)}
            onSaved={() => {
              setAccess(null);
              props.onChanged();
            }}
          />
        )}
      </Show>
    </section>
  );
}
