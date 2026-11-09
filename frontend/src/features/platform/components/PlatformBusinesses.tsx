import { useState } from 'react';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../../shared/industry';
import { formatAgo, formatDate } from '../../../shared/format';
import { useMediaQuery } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, Chips, EmptyState, Menu, SearchBox, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction, useConfirm } from '../../../shared/ui';
import DataTable from '../../../shared/DataTable';
import type { PlatformBusiness } from '../../account';
import type { Industry } from '../../../shared/types';
import { cn } from '@/lib/utils';
import type { Credentials } from './BusinessSheets';
import * as platformApi from '../platform.api';

type Filter = 'all' | 'active' | 'blocked' | 'waiting';

const ago = (iso: string | null) => (iso ? formatAgo(Date.now() - new Date(iso).getTime()) : null);
const industryIcon = (i: Industry | undefined) => INDUSTRIES.find((x) => x.value === (i ?? 'game_club'))?.icon ?? 'grid';

function StatusBadges({ b }: { b: PlatformBusiness }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {b.status === 'blocked' ? <Badge tone="danger">заблокирован</Badge> : <Badge tone="success">работает</Badge>}
      {b.owner?.mustChangePassword && <Badge tone="warning">ждёт смены пароля</Badge>}
    </span>
  );
}

/**
 * Бизнесы платформы: на компьютере — таблица с поиском и фильтрами, на телефоне — карточки.
 * Данные бизнеса (клиенты, деньги) администратору системы не видны — только владелец и состояние.
 */
export default function PlatformBusinesses({
  businesses,
  onCreate,
  onRename,
  onCredentials,
  onChanged,
}: {
  businesses: PlatformBusiness[];
  onCreate: () => void;
  onRename: (b: PlatformBusiness) => void;
  onCredentials: (c: Credentials) => void;
  onChanged: () => void;
}) {
  const desktop = useMediaQuery('(min-width: 900px)');
  const confirm = useConfirm();
  const { run } = useAction();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const counts = {
    active: businesses.filter((b) => b.status === 'active').length,
    blocked: businesses.filter((b) => b.status === 'blocked').length,
    waiting: businesses.filter((b) => b.owner?.mustChangePassword).length,
  };
  const needle = q.trim().toLowerCase();
  const shown = businesses.filter((b) => {
    if (filter === 'active' && b.status !== 'active') return false;
    if (filter === 'blocked' && b.status !== 'blocked') return false;
    if (filter === 'waiting' && !b.owner?.mustChangePassword) return false;
    if (!needle) return true;
    return [b.name, b.owner?.fullName, b.owner?.username, INDUSTRY_LABELS[b.industry ?? 'game_club']].some((s) => s?.toLowerCase().includes(needle));
  });

  const actions = (b: PlatformBusiness) => (
    <Menu
      label={b.name}
      items={[
        { label: 'Переименовать', icon: 'edit', onClick: () => onRename(b) },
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
            const r = await run(() => platformApi.resetOwnerPassword<{ owner: { username: string; tempPassword: string } }>(b.id));
            if (r) {
              onCredentials({ title: 'Новый временный пароль', businessName: b.name, username: r.owner.username, tempPassword: r.owner.tempPassword });
              onChanged();
            }
          },
        },
        b.status === 'blocked'
          ? {
              label: 'Разблокировать',
              icon: 'check',
              onClick: async () => {
                const r = await run(() => platformApi.unblockBusiness(b.id), { success: 'Бизнес разблокирован' });
                if (r) onChanged();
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
                const r = await run(() => platformApi.blockBusiness(b.id, { reason: ok.reason }), { success: 'Бизнес заблокирован' });
                if (r) onChanged();
              },
            },
      ]}
    />
  );

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox className="min-w-[220px] flex-1" placeholder="Название, владелец или логин" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск бизнеса" />
        <Button tone="primary" icon="plus" onClick={onCreate}>
          Зарегистрировать бизнес
        </Button>
      </div>
      <Chips
        scroll
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: `Все · ${businesses.length}` },
          { value: 'active', label: `Работают · ${counts.active}` },
          ...(counts.blocked ? [{ value: 'blocked' as const, label: `Заблокированы · ${counts.blocked}`, tone: 'danger' as const }] : []),
          ...(counts.waiting ? [{ value: 'waiting' as const, label: `Ждут смены пароля · ${counts.waiting}`, tone: 'warning' as const }] : []),
        ]}
      />
      {businesses.length === 0 ? (
        <EmptyState icon="grid" title="Бизнесов нет" text="Зарегистрируйте первый — система выдаст временный пароль владельцу." />
      ) : shown.length === 0 ? (
        <EmptyState icon="search" title="Ничего не нашлось" text="Измените поиск или фильтр." />
      ) : desktop ? (
        <DataTable
          rows={shown}
          rowKey={(b) => b.id}
          caption="Бизнесы платформы"
          rowClass={(b) => (b.status === 'blocked' ? '[&>td]:opacity-70' : '')}
          columns={[
            {
              key: 'name',
              title: 'Бизнес',
              render: (b) => (
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-2 text-muted-foreground">
                    <Icon name={industryIcon(b.industry)} size={20} />
                  </span>
                  <span className="min-w-0">
                    <b className="block truncate">{b.name}</b>
                    <small className="block text-[12px] text-muted-foreground">{INDUSTRY_LABELS[b.industry ?? 'game_club']}</small>
                  </span>
                </span>
              ),
            },
            {
              key: 'owner',
              title: 'Владелец',
              width: '22%',
              render: (b) =>
                b.owner ? (
                  <span className="min-w-0">
                    <span className="block truncate">{b.owner.fullName}</span>
                    <small className="block font-mono text-[12px] text-muted-foreground">{b.owner.username}</small>
                  </span>
                ) : (
                  <span className="text-faint">без владельца</span>
                ),
            },
            { key: 'staff', title: 'Сотрудников', width: '110px', align: 'right', render: (b) => <span className="tabular-nums">{b.staffCount}</span> },
            { key: 'status', title: 'Состояние', width: '200px', render: (b) => <StatusBadges b={b} /> },
            {
              key: 'seen',
              title: 'Владелец заходил',
              width: '150px',
              render: (b) => (b.owner?.lastSeenAt ? ago(b.owner.lastSeenAt) : <span className="text-faint">ещё не входил</span>),
            },
            { key: 'since', title: 'С', width: '110px', render: (b) => <span className="tabular-nums text-muted-foreground">{formatDate(b.createdAt)}</span> },
            { key: 'menu', title: '', width: '52px', align: 'right', render: actions },
          ]}
        />
      ) : (
        <div className={cn(cardList, cardListCols)}>
          {shown.map((b) => (
            <div {...cardItem()} key={b.id} style={{ opacity: b.status === 'blocked' ? 0.7 : 1 }}>
              <div className={itemMain}>
                <div className={itemTitle}>{b.name}</div>
                <div className={itemSub}>
                  {INDUSTRY_LABELS[b.industry ?? 'game_club']} · сотрудников: {b.staffCount}
                </div>
                <div className={itemSub}>{b.owner ? `${b.owner.fullName} · ${b.owner.username}` : 'без владельца'}</div>
                <div className="mt-1.5">
                  <StatusBadges b={b} />
                </div>
                <div className={cn(itemSub, 'mt-1')}>
                  с {formatDate(b.createdAt)}
                  {b.owner?.lastSeenAt ? ` · владелец заходил ${ago(b.owner.lastSeenAt)}` : ' · владелец ещё не входил'}
                </div>
              </div>
              {actions(b)}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
