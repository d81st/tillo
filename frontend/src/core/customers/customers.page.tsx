import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { useDebounced, useMediaQuery, usePolling } from '../../shared/hooks';
import { formatPhone, formatUZS, plural } from '../../shared/format';
import { usePageRefresh } from '../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, SearchBox, Skeleton, Toolbar, cardItem, cardList, cardListCols, hideNarrow, itemMain, itemSide, itemSub, itemTitle } from '../../shared/ui';
import type { Customer } from './customers.types';
import { TrustBadge } from '../debts';
import CustomerCard from './components/CustomerCard';
import CustomerEditSheet from './components/CustomerEditSheet';
import DataTable from '../../shared/DataTable';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { useCustomerModules } from './customers.modules';
import * as customersApi from './customers.api';

export default function CustomersPage() {
  const { canAny, hasModule } = useAuth();
  // Колонки и значки модулей: визиты клуба, скидка по умолчанию
  const mods = useCustomerModules();
  const withDiscount = mods.some((m) => m.discount);
  const withDebts = hasModule('debts');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const data = usePolling(() => customersApi.listCustomers<Customer[]>(encodeURIComponent(dq)), 0, [dq]);
  const [creating, setCreating] = useState(false);
  const [card, setCard] = useState<number | null>(null);
  // Из быстрого поиска: /customers?open=ID — сразу открыть карточку
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const id = Number(params.get('open'));
    if (Number.isInteger(id) && id > 0) {
      setCard(id);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);
  usePageRefresh(data.refresh);
  const canEdit = canAny('session.start', 'debts.manage', 'settings.manage');
  const desktop = useMediaQuery('(min-width: 1024px)');
  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        {canEdit && <Button tone="primary" size="sm" icon="plus" onClick={() => setCreating(true)}>Клиент</Button>}
      </Toolbar>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-4">
        <SearchBox type="search" className="lg:max-w-[420px] lg:flex-1" value={q} placeholder="Имя или телефон" onChange={(e) => setQ(e.target.value)}/>
        {data.data && (
          <span className="text-[14px] text-muted-foreground">
            {/* Список приходит не больше 200 строк — тогда честно говорим, что показаны первые */}
            {data.data.length >= 200
              ? 'Показаны первые 200 — уточните поиск'
              : `${dq ? 'Нашли' : 'Всего'}: ${data.data.length} ${plural(data.data.length, 'клиент', 'клиента', 'клиентов')}`}
          </span>
        )}
      </div>
      {data.error && <div className="mt-3"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      <div className={cn('mt-3', card !== null && 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)] lg:items-start lg:gap-4')}>
      <div className={cn(card !== null && 'max-lg:hidden', desktop ? '' : cn(cardList, cardListCols))}>
        {data.loading && !data.data ? (
          <Skeleton lines={5} />
        ) : (data.data ?? []).length === 0 ? (
          <EmptyState icon="book" title={dq ? 'Никого не нашли' : 'Клиентов пока нет'} text={withDebts ? 'Добавьте клиента кнопкой «+ Клиент» или при записи долга — так история и долги привязываются к человеку.' : 'Добавьте клиента кнопкой «+ Клиент» — так визиты привязываются к человеку.'} />
        ) : desktop ? (
          <DataTable
            caption="Клиенты"
            rows={data.data ?? []}
            rowKey={(c) => c.id}
            onOpen={(c) => setCard(c.id)}
            rowClass={(c) => (c.id === card ? 'bg-[var(--accent-soft)]' : '')}
            columns={[
              {
                key: 'name',
                title: 'Клиент',
                render: (c) => (
                  <span className="inline-flex min-w-0 items-center gap-2.5">
                    <Avatar className="size-8 text-[13px]"><AvatarFallback>{c.name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
                    <b>{c.name}</b>
                  </span>
                ),
              },
              { key: 'phone', title: 'Телефон', width: '170px', render: (c) => (c.phone ? <span className="tabular-nums">{formatPhone(c.phone)}</span> : <span className="text-faint">—</span>) },
              ...mods.flatMap((m) =>
                (m.columns ?? []).map((col) => ({
                  key: col.key,
                  title: col.title,
                  align: col.align,
                  width: col.width,
                  render: (c: Customer) => {
                    const v = col.value(c);
                    return v === null ? <span className="text-faint">—</span> : <span className="tabular-nums">{v}</span>;
                  },
                })),
              ),
              ...(withDebts
                ? [
                    { key: 'debt', title: 'Долг', align: 'right' as const, width: '130px', render: (c: Customer) => (c.debt > 0 ? <b className="tabular-nums text-money-debt print:text-black">{formatUZS(c.debt)}</b> : <span className="text-faint">—</span>) },
                  ]
                : []),
              {
                key: 'tags',
                title: '',
                render: (c) => (
                  <span className="flex items-center gap-2 flex-wrap" style={{ gap: 4 }}>
                    {withDebts && c.trustStatus !== 'normal' && <TrustBadge status={c.trustStatus} />}
                    {withDiscount && c.defaultDiscountPct > 0 && <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>}
                  </span>
                ),
              },
            ]}
          />
        ) : (
          (data.data ?? []).map((c) => (
            <button
              key={`${c.fromGroup ? 'g' : 'c'}${c.id}`}
              type="button"
              {...cardItem({ button: true })}
              onClick={async () => {
                // Клиент другого бизнеса группы: заводим его карточку здесь и открываем
                if (!c.fromGroup) return setCard(c.id);
                const r = await customersApi.adoptCustomer<{ id: number }>(c.id).catch(() => null);
                if (r) {
                  data.refresh();
                  setCard(r.id);
                }
              }}
            >
              <Avatar className={hideNarrow}><AvatarFallback>{c.name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
              <div className={itemMain}>
                <div className={itemTitle}>{c.name}</div>
                <div className={itemSub}>
                  {c.phone ? formatPhone(c.phone) : 'без телефона'}
                  {mods.map((m) => m.listSub?.(c) ?? '').join('')}
                  {c.fromGroup ? ` · из «${c.fromGroup}» — нажмите, чтобы завести карточку` : ''}
                </div>
              </div>
              <div className={itemSide}>
                {withDebts && c.trustStatus !== 'normal' && <TrustBadge status={c.trustStatus} />}
                {withDebts && c.debt > 0 && <Badge tone="warning">долг {formatUZS(c.debt)}</Badge>}
                {withDiscount && c.defaultDiscountPct > 0 && <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>}
              </div>
            </button>
          ))
        )}
      </div>
      {card !== null && <CustomerCard inline customerId={card} onClose={() => setCard(null)} onChanged={data.refresh} />}
      </div>
      {creating && <CustomerEditSheet customer={null} onClose={() => setCreating(false)} onDone={() => { setCreating(false); data.refresh(); }} />}
    </div>
  );
}
