import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useDebounced, usePolling } from '../shared/hooks';
import { formatDate, formatDateTime, formatPhone, formatUZS, maskPhone, methodLabel, TRUST_LABELS } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh } from '../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, Toolbar, useAction, useFormError } from '../shared/ui';
import type { Booking, CreditHistory, Customer, CustomerRef, TrustStatus } from '../shared/types';
import CustomerPicker, { emptyCustomer, type CustomerValue } from '../components/CustomerPicker';
import { CreditSummary, TrustBadge } from '../components/Credit';
import { intRange, phone as phoneRule, required } from '../shared/validate';

interface Detail extends Customer {
  limit: number;
  credit: CreditHistory;
  guarantor: CustomerRef | null;
  sessions: Array<{ id: number; startedAt: string; minutes: number; total: number; paymentMethod: string; stationName: string }>;
}

/** Брони клиента: сколько раз бронировал, приходил и не приходил — для решения о следующей брони */
function CustomerBookings({ customerId }: { customerId: number }) {
  const data = usePolling(() => api<{ total: number; arrived: number; noShow: number; cancelled: number; rows: Booking[] }>(`/api/bookings/customers/${customerId}`), 0, [customerId]);
  const d = data.data;
  if (!d || d.total === 0) return null;
  return (
    <div className={`notice ${d.noShow > 0 ? 'notice-warning' : 'notice-info'}`}>
      <Icon name="calendar" size={20} />
      <span>
        Брони: {d.total} · пришёл {d.arrived} · не пришёл {d.noShow} · отменено {d.cancelled}
        {d.rows[0] ? ` · последняя ${formatDateTime(d.rows[0].startsAt)}` : ''}
      </span>
    </div>
  );
}

function CustomerSheet({ customer, onClose, onDone }: { customer: Customer | null; onClose: () => void; onDone: () => void }) {
  const { can, user, hasModule } = useAuth();
  const withSessions = hasModule('stations');
  const { run, pending } = useAction();
  const manager = user?.role === 'owner' || user?.role === 'admin';
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ? maskPhone(customer.phone) : '');
  const [note, setNote] = useState(customer?.note ?? '');
  const [discount, setDiscount] = useState(String(customer?.defaultDiscountPct ?? 0));
  const [active, setActive] = useState(customer?.isActive ?? true);
  const [status, setStatus] = useState<TrustStatus>(customer?.trustStatus ?? 'normal');
  const [statusReason, setStatusReason] = useState('');
  const [limit, setLimit] = useState<number | null>(customer?.personalLimit ?? null);
  const [consent, setConsent] = useState(!!customer?.consentAt);
  const [guarantor, setGuarantor] = useState<CustomerValue>({ ...emptyCustomer });
  const [detail, setDetail] = useState<Detail | null>(null);

  usePolling(async () => {
    if (!customer) return null;
    const d = await api<Detail>(`/api/customers/${customer.id}`);
    setDetail(d);
    if (d.guarantor) setGuarantor({ customerId: d.guarantor.id, customerName: d.guarantor.name, phone: d.guarantor.phone, trustStatus: d.guarantor.trustStatus });
    return d;
  }, 0, [customer?.id]);

  const statusChanged = !!customer && status !== customer.trustStatus;
  const hasHistory = (detail?.credit.debtsCount ?? 0) > 0;
  const form = useFormError([
    ['name', required(name, 'Укажите имя клиента')],
    ['phone', phoneRule(phone)],
    ['defaultDiscountPct', withSessions && intRange(discount, 0, 100, 'Скидка — целое число от 0 до 100', { optional: true })],
    ['statusReason', statusChanged && statusReason.trim().length < 3 && 'Укажите причину смены статуса — минимум 3 символа'],
    ['guarantorId', !!customer && guarantor.customerId === customer.id && 'Клиент не может быть поручителем сам себе'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name.trim(),
      phone,
      note: note.trim(),
      defaultDiscountPct: Number(discount) || 0,
      isActive: active,
      guarantorId: guarantor.customerId ?? null,
      consent,
      ...(customer && manager ? { trustStatus: status, personalLimit: limit, statusReason: statusReason.trim() } : {}),
    };
    const r = await run(() => api(customer ? `/api/customers/${customer.id}` : '/api/customers', { method: customer ? 'PUT' : 'POST', body }), {
      success: customer ? 'Клиент сохранён' : 'Клиент добавлен',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet
      title={customer ? customer.name : 'Новый клиент'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={customer ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}
    >
      {detail && <CreditSummary credit={detail.credit} limit={detail.limit} status={detail.trustStatus} />}
      {customer && hasModule('bookings') && <CustomerBookings customerId={customer.id} />}
      <Field label="Имя *" error={form.of('name')}>
        <input type="text" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Телефон" error={form.of('phone')}>
        <input type="tel" inputMode="tel" placeholder="+998 XX XXX XX XX" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} />
      </Field>
      {customer && (
        <div className="card card-tight stack">
          <b>Доверие</b>
          <Field label="Статус" hint={manager ? undefined : 'Меняет администратор или владелец'} error={form.of('trustStatus')}>
            <Chips
              options={(['reliable', 'normal', 'watch', 'stop'] as TrustStatus[]).map((t) => ({ value: t, label: TRUST_LABELS[t], tone: t === 'stop' ? 'danger' : t === 'watch' ? 'warning' : undefined }))}
              value={status}
              onChange={(v) => manager && setStatus(v)}
            />
          </Field>
          {statusChanged && (
            <Field label="Причина смены статуса *" error={form.of('statusReason')}>
              <input type="text" value={statusReason} maxLength={200} placeholder="Вернул всё вовремя / третий раз просрочил" onChange={(e) => setStatusReason(e.target.value)} />
            </Field>
          )}
          <Field label="Личный лимит долга" hint={`Пусто — лимит по статусу${detail ? ` (сейчас ${formatUZS(detail.limit)})` : ''}`} error={form.of('personalLimit')}>
            <MoneyInput value={limit} onChange={setLimit} disabled={!manager} placeholder="по статусу" />
          </Field>
        </div>
      )}
      <CustomerPicker
        value={guarantor}
        onChange={(g) => setGuarantor(g.customerId === customer?.id ? { ...emptyCustomer } : g)}
        label="Поручитель"
        existingOnly
        showPhone={false}
        error={form.of('guarantorId')}
      />
      {detail?.guarantor && (
        <div className="muted" style={{ fontSize: 13 }}>
          Поручитель — клиент клуба: его статус «{TRUST_LABELS[detail.guarantor.trustStatus]}».
        </div>
      )}
      {withSessions && <Field label="Скидка по умолчанию, %" hint={can('discount.apply') ? 'Подставится при оплате сессии этого клиента' : 'Назначает сотрудник с правом скидок'} error={form.of('defaultDiscountPct')}>
        <NumberStepper value={discount} onChange={setDiscount} min={0} max={100} step={5} suffix="%" disabled={!can('discount.apply')} label="Скидка по умолчанию" />
      </Field>}
      <Field label="Заметка">
        <input type="text" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Switch checked={consent} onChange={setConsent} label="Согласие на хранение данных" description="Клиент согласен, что клуб хранит его имя, телефон и историю долгов" />
      {customer && (
        <Switch
          checked={active}
          onChange={setActive}
          disabled={hasHistory}
          label="Активен"
          description={hasHistory ? 'Клиента с историей долгов нельзя скрыть из базы' : 'Отключённые клиенты не показываются в поиске'}
        />
      )}
      {form.of('isActive') && <div className="field-msg">{form.of('isActive')}</div>}
      {detail && withSessions && (
        <>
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
  const { canAny, hasModule } = useAuth();
  const withSessions = hasModule('stations');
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
          <EmptyState icon="book" title={dq ? 'Никого не нашли' : 'Клиентов пока нет'} text="Добавьте клиента кнопкой «+ Клиент» или при записи долга — так история и долги привязываются к человеку." />
        ) : (
          (data.data ?? []).map((c) => (
            <button key={c.id} type="button" className="item" onClick={() => canEdit && setEdit(c)}>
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
                {c.trustStatus !== 'normal' && <TrustBadge status={c.trustStatus} />}
                {c.debt > 0 && <Badge tone="warning">долг {formatUZS(c.debt)}</Badge>}
                {withSessions && c.defaultDiscountPct > 0 && <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>}
              </div>
            </button>
          ))
        )}
      </div>
      {edit && <CustomerSheet customer={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
    </div>
  );
}
