import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useDebounced, usePolling } from '../shared/hooks';
import { formatDate, formatDateTime, formatPhone, formatUZS, maskPhone, methodLabel } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh } from '../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Field, Sheet, SheetActions, Skeleton, Switch, Toolbar, useAction, useFormError } from '../shared/ui';
import type { Customer } from '../shared/types';

interface Detail extends Customer {
  sessions: Array<{ id: number; startedAt: string; minutes: number; total: number; paymentMethod: string; stationName: string }>;
}

function CustomerSheet({ customer, onClose, onDone }: { customer: Customer | null; onClose: () => void; onDone: () => void }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const form = useFormError();
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ? maskPhone(customer.phone) : '');
  const [note, setNote] = useState(customer?.note ?? '');
  const [discount, setDiscount] = useState(String(customer?.defaultDiscountPct ?? 0));
  const [active, setActive] = useState(customer?.isActive ?? true);
  const [detail, setDetail] = useState<Detail | null>(null);

  usePolling(async () => {
    if (!customer) return null;
    const d = await api<Detail>(`/api/customers/${customer.id}`);
    setDetail(d);
    return d;
  }, 0, [customer?.id]);

  async function submit() {
    form.clear();
    const body = { name: name.trim(), phone, note: note.trim(), defaultDiscountPct: Number(discount) || 0, isActive: active };
    const r = await run(() => api(customer ? `/api/customers/${customer.id}` : '/api/customers', { method: customer ? 'PUT' : 'POST', body }), {
      success: customer ? 'Клиент сохранён' : 'Клиент добавлен',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet title={customer ? customer.name : 'Новый клиент'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={customer ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} disabled={!name.trim()} />}>
      <Field label="Имя *" error={form.of('name')}>
        <input type="text" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Телефон" error={form.of('phone')}>
        <input type="tel" inputMode="tel" placeholder="+998 XX XXX XX XX" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} />
      </Field>
      <Field label="Скидка по умолчанию, %" hint={can('discount.apply') ? 'Подставится при оплате сессии этого клиента' : 'Назначает сотрудник с правом скидок'} error={form.of('defaultDiscountPct')}>
        <input type="number" inputMode="numeric" min={0} max={100} value={discount} disabled={!can('discount.apply')} onChange={(e) => setDiscount(e.target.value)} />
      </Field>
      <Field label="Заметка">
        <input type="text" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {customer && <Switch checked={active} onChange={setActive} label="Активен" description="Отключённые клиенты не показываются в поиске" />}
      {detail && (
        <>
          {detail.debt > 0 && <div className="notice notice-warning"><Icon name="debt" size={20} /><span>Долг: <b>{formatUZS(detail.debt)}</b></span></div>}
          <b>Последние визиты</b>
          {detail.sessions.length === 0 ? (
            <div className="muted">Визитов пока нет</div>
          ) : (
            <div className="lines">
              {detail.sessions.map((s) => (
                <div className="line" key={s.id}>
                  <span className="line-label"><span>{s.stationName} · #{s.id}<small style={{ display: 'block' }}>{formatDateTime(s.startedAt)} · {methodLabel(s.paymentMethod)}</small></span></span>
                  <span className="line-value">{formatUZS(s.total)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

export default function CustomersPage() {
  const { canAny } = useAuth();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const data = usePolling(() => api<Customer[]>(`/api/customers?limit=200&q=${encodeURIComponent(dq)}`), 0, [dq]);
  const [edit, setEdit] = useState<Customer | 'new' | null>(null);
  usePageRefresh(data.refresh);
  const canEdit = canAny('session.start', 'debts.manage', 'settings.manage');
  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        {canEdit && <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')}>Клиент</Button>}
      </Toolbar>
      <div className="search">
        <Icon name="search" size={16} />
        <input type="search" value={q} placeholder="Имя или телефон" onChange={(e) => setQ(e.target.value)} />
      </div>
      {data.error && <div className="mt"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      <div className="list mt">
        {data.loading && !data.data ? (
          <Skeleton lines={5} />
        ) : (data.data ?? []).length === 0 ? (
          <EmptyState icon="book" title={dq ? 'Никого не нашли' : 'Клиентов пока нет'} text="Клиенты добавляются при старте сессии или оформлении долга — так история и долги привязываются к человеку." />
        ) : (
          (data.data ?? []).map((c) => (
            <button key={c.id} type="button" className="item" onClick={() => canEdit && setEdit(c)}>
              <div className="avatar">{c.name.slice(0, 1).toUpperCase()}</div>
              <div className="item-main">
                <div className="item-title">{c.name}</div>
                <div className="item-sub">
                  {c.phone ? formatPhone(c.phone) : 'без телефона'}
                  {c.visits ? ` · визитов: ${c.visits}` : ''}
                  {c.lastVisit ? ` · был ${formatDate(c.lastVisit)}` : ''}
                </div>
              </div>
              <div className="item-side">
                {c.debt > 0 && <Badge tone="warning">долг {formatUZS(c.debt)}</Badge>}
                {c.defaultDiscountPct > 0 && <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>}
              </div>
            </button>
          ))
        )}
      </div>
      {edit && <CustomerSheet customer={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
    </div>
  );
}
