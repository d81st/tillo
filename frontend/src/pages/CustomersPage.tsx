import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useDebounced, useMediaQuery, usePolling } from '../shared/hooks';
import { formatDate, formatPhone, formatUZS } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh } from '../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Skeleton, Toolbar } from '../shared/ui';
import type { Customer } from '../shared/types';
import { TrustBadge } from '../components/Credit';
import CustomerCard from '../components/CustomerCard';
import CustomerEditSheet from '../components/CustomerEditSheet';
import DataTable from '../components/DataTable';

export default function CustomersPage() {
  const { canAny, hasModule } = useAuth();
  const withSessions = hasModule('stations');
  const withDebts = hasModule('debts');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const data = usePolling(() => api<Customer[]>(`/api/customers?limit=200&q=${encodeURIComponent(dq)}`), 0, [dq]);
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
      <div className="search">
        <Icon name="search" size={16} />
        <input type="search" value={q} placeholder="Имя или телефон" onChange={(e) => setQ(e.target.value)} />
      </div>
      {data.error && <div className="mt"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      <div className={desktop ? 'mt' : 'list list-cols mt'}>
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
            columns={[
              {
                key: 'name',
                title: 'Клиент',
                render: (c) => (
                  <span className="dt-person">
                    <span className="avatar avatar-sm">{c.name.slice(0, 1).toUpperCase()}</span>
                    <b>{c.name}</b>
                  </span>
                ),
              },
              { key: 'phone', title: 'Телефон', render: (c) => (c.phone ? <span className="num">{formatPhone(c.phone)}</span> : <span className="faint">—</span>) },
              ...(withSessions
                ? [
                    { key: 'visits', title: 'Визиты', align: 'right' as const, render: (c: Customer) => <span className="num">{c.visits || '—'}</span> },
                    { key: 'last', title: 'Был', render: (c: Customer) => (c.lastVisit ? formatDate(c.lastVisit) : <span className="faint">—</span>) },
                  ]
                : []),
              ...(withDebts
                ? [
                    { key: 'debt', title: 'Долг', align: 'right' as const, render: (c: Customer) => (c.debt > 0 ? <b className="num money-debt">{formatUZS(c.debt)}</b> : <span className="faint">—</span>) },
                  ]
                : []),
              {
                key: 'tags',
                title: '',
                render: (c) => (
                  <span className="row wrap" style={{ gap: 4 }}>
                    {withDebts && c.trustStatus !== 'normal' && <TrustBadge status={c.trustStatus} />}
                    {withSessions && c.defaultDiscountPct > 0 && <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>}
                  </span>
                ),
              },
            ]}
          />
        ) : (
          (data.data ?? []).map((c) => (
            <button key={c.id} type="button" className="item" onClick={() => setCard(c.id)}>
              <div className="avatar hide-narrow">{c.name.slice(0, 1).toUpperCase()}</div>
              <div className="item-main">
                <div className="item-title">{c.name}</div>
                <div className="item-sub">
                  {c.phone ? formatPhone(c.phone) : 'без телефона'}
                  {withSessions && c.visits ? ` · визитов: ${c.visits}` : ''}
                  {withSessions && c.lastVisit ? ` · был ${formatDate(c.lastVisit)}` : ''}
                </div>
              </div>
              <div className="item-side">
                {withDebts && c.trustStatus !== 'normal' && <TrustBadge status={c.trustStatus} />}
                {withDebts && c.debt > 0 && <Badge tone="warning">долг {formatUZS(c.debt)}</Badge>}
                {withSessions && c.defaultDiscountPct > 0 && <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>}
              </div>
            </button>
          ))
        )}
      </div>
      {creating && <CustomerEditSheet customer={null} onClose={() => setCreating(false)} onDone={() => { setCreating(false); data.refresh(); }} />}
      {card !== null && <CustomerCard customerId={card} onClose={() => setCard(null)} onChanged={data.refresh} />}
    </div>
  );
}
