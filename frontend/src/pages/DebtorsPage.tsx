import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useDebounced, usePolling } from '../shared/hooks';
import { addDays, formatAgeDays, formatDate, formatDateTime, formatPhone, formatUZS, todayISO } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, Menu, Money, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, Toolbar, useAction, useConfirm, useFormError } from '../shared/ui';
import type { DebtHistory, Debtor } from '../shared/types';
import CustomerPicker, { emptyCustomer, type CustomerValue } from '../components/CustomerPicker';

interface DebtorsResp {
  kpi: { activeTotal: number; debtorsCount: number; avgDebt: number };
  rows: Debtor[];
}

function NewDebtSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const form = useFormError();
  const [customer, setCustomer] = useState<CustomerValue>({ ...emptyCustomer });
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [due, setDue] = useState('');
  async function submit() {
    form.clear();
    const r = await run(
      () =>
        api('/api/debts', {
          method: 'POST',
          body: {
            customerId: customer.customerId,
            customerName: customer.customerId ? undefined : customer.customerName.trim(),
            phone: customer.customerId ? undefined : customer.phone || undefined,
            amount: amount ?? 0,
            reason: reason.trim(),
            dueDate: due || undefined,
          },
        }),
      { success: 'Долг записан', onError: form.handle },
    );
    if (r) onDone();
  }
  return (
    <Sheet title="Новый долг" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Добавить" onPrimary={submit} loading={pending} disabled={!amount || (!customer.customerId && customer.customerName.trim().length < 2)} />}>
      <CustomerPicker value={customer} onChange={setCustomer} required error={form.of('customerName', 'customerId', 'phone')} />
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Причина">
        <input type="text" value={reason} maxLength={200} placeholder="Под запись" onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Field label="Срок">
        <Chips options={[{ value: '', label: 'Без срока' }, { value: todayISO(), label: 'Сегодня' }, { value: addDays(todayISO(), 7), label: '+7 дней' }, { value: addDays(todayISO(), 30), label: '+30 дней' }]} value={due} onChange={setDue} />
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} style={{ marginTop: 8 }} />
      </Field>
    </Sheet>
  );
}

function PaySheet({ d, onClose, onDone }: { d: Debtor; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const form = useFormError();
  const [amount, setAmount] = useState<number | null>(d.remaining);
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const over = (amount ?? 0) > d.remaining;
  async function submit() {
    const r = await run(() => api<{ remaining: number; closed: boolean }>(`/api/debts/customers/${d.customerId}/pay`, { method: 'POST', body: { amount: amount ?? 0, method } }), {
      success: (amount ?? 0) >= d.remaining ? 'Долг закрыт' : 'Оплата принята',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet title="Оплата долга" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Принять" tone="success" onPrimary={submit} loading={pending} disabled={!amount || over} />}>
      <div className="card card-tight">
        <div className="item-title">{d.name}</div>
        {d.phone && <div className="item-sub">{formatPhone(d.phone)}</div>}
        <div className="mt money-out" style={{ fontWeight: 700 }}>Остаток: {formatUZS(d.remaining)}</div>
      </div>
      <Field label="Сумма *" error={over ? 'Больше остатка долга' : form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Chips options={[{ value: d.remaining, label: 'Весь остаток' }, { value: Math.ceil(d.remaining / 2 / 100) * 100, label: 'Половина' }]} value={amount} onChange={setAmount} />
      <Field label="Способ оплаты *">
        <Segmented block value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Наличные' }, { value: 'card', label: 'Карта' }]} />
      </Field>
    </Sheet>
  );
}

function HistorySheet({ customerId, onClose, onChanged }: { customerId: number; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const h = usePolling(() => api<DebtHistory>(`/api/debts/customers/${customerId}`), 0, [customerId]);
  const d = h.data;
  return (
    <Sheet title={d ? `${d.customer.name} — история долга` : 'История долга'} onClose={onClose}>
      {!d ? (
        <Skeleton lines={5} />
      ) : (
        <>
          <div className="grid-2">
            <div className="kpi kpi-out"><span className="kpi-label">Остаток</span><span className="kpi-value">{formatUZS(d.remaining)}</span>{d.oldestActiveAt && <span className="kpi-sub">висит {formatAgeDays(d.oldestActiveAt)}</span>}</div>
            <div className="kpi kpi-in"><span className="kpi-label">Оплачено</span><span className="kpi-value">{formatUZS(d.paid)}</span>{d.writtenOff > 0 && <span className="kpi-sub">списано {formatUZS(d.writtenOff)}</span>}</div>
          </div>
          {d.dueDate && (
            <div className={`notice ${new Date(d.dueDate) < new Date(todayISO()) ? 'notice-danger' : 'notice-info'}`}>
              <Icon name="calendar" size={20} />
              <span>Срок возврата: {formatDate(d.dueDate)}{new Date(d.dueDate) < new Date(todayISO()) ? ' — просрочен' : ''}</span>
            </div>
          )}
          <div className="lines">
            {d.events.map((e, i) => (
              <div className="line" key={i}>
                <span className="line-label">
                  <Icon name={e.type === 'debt' ? 'debt' : e.type === 'payment' ? 'check' : 'undo'} size={16} />
                  <span>
                    {e.title}
                    <small style={{ display: 'block' }}>{formatDateTime(e.at)}{e.user ? ` · ${e.user}` : ''}</small>
                  </span>
                </span>
                <span className="line-value">
                  <Money value={e.type === 'debt' ? e.amount : e.amount} tone={e.type === 'debt' ? 'out' : e.type === 'payment' ? 'in' : 'debt'} signed />
                </span>
                {e.type === 'payment' && e.paymentId && can('session.void') && (
                  <Menu
                    label="Операция"
                    items={[
                      {
                        label: 'Отменить ошибочную оплату',
                        icon: 'undo',
                        danger: true,
                        onClick: async () => {
                          const c = await confirm({ title: 'Отменить оплату?', message: `${formatUZS(-e.amount)} вернётся в долг. Действие попадёт в аудит.`, confirmText: 'Отменить оплату', danger: true, reason: { label: 'Причина', required: true } });
                          if (!c.ok) return;
                          const r = await run(() => api(`/api/debts/payments/${e.paymentId}/void`, { method: 'POST', body: { reason: c.reason } }), { success: 'Оплата отменена' });
                          if (r) {
                            h.refresh();
                            onChanged();
                          }
                        },
                      },
                    ]}
                  />
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}

export default function DebtorsPage() {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const { refresh: refreshSummary } = useSummary();
  const [tab, setTab] = useState<'active' | 'closed'>('active');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('amount');
  const dq = useDebounced(q, 300);
  const data = usePolling(() => api<DebtorsResp>(`/api/debts/debtors?status=${tab}&sort=${sort}&q=${encodeURIComponent(dq)}`), 30000, [tab, sort, dq]);
  const [sheet, setSheet] = useState<'new' | null>(null);
  const [paying, setPaying] = useState<Debtor | null>(null);
  const [history, setHistory] = useState<number | null>(null);
  const reload = async () => {
    await Promise.all([data.refresh(), refreshSummary()]);
  };
  usePageRefresh(reload);
  const k = data.data?.kpi;
  const manage = can('debts.manage');

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={reload}>
        {manage && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setSheet('new')}>
            Долг
          </Button>
        )}
      </Toolbar>
      <div className="grid-2 wide-4">
        <div className="kpi kpi-out"><span className="kpi-label">Всего активного долга</span>{k ? <span className="kpi-value">{formatUZS(k.activeTotal)}</span> : <span className="skeleton" style={{ height: 24 }} />}</div>
        <div className="kpi"><span className="kpi-label">Должников</span>{k ? <span className="kpi-value">{k.debtorsCount}</span> : <span className="skeleton" style={{ height: 24 }} />}</div>
        <div className="kpi kpi-debt"><span className="kpi-label">Средний долг</span>{k ? <span className="kpi-value">{formatUZS(k.avgDebt)}</span> : <span className="skeleton" style={{ height: 24 }} />}</div>
      </div>
      {k && (
        <div className="notice notice-warning mt">
          <Icon name="alert" size={20} />
          <span>Всего непогашено по системе: <b className="money-debt">{formatUZS(k.activeTotal)}</b> ({k.debtorsCount} клиентов)</span>
        </div>
      )}

      <div className="stack mt">
        <Segmented block value={tab} onChange={setTab} options={[{ value: 'active', label: 'Активные' }, { value: 'closed', label: 'Закрытые' }]} />
        <div className="form-row">
          <div className="search">
            <Icon name="search" size={16} />
            <input type="search" value={q} placeholder="Имя или телефон" onChange={(e) => setQ(e.target.value)} />
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Сортировка">
            <option value="amount">Крупные долги сверху</option>
            <option value="age">Старые сверху</option>
            <option value="recent">Новые сверху</option>
            <option value="name">По имени</option>
          </select>
        </div>
      </div>

      {data.error && <div className="mt"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      <div className="list mt">
        {data.loading && !data.data ? (
          <Skeleton lines={5} />
        ) : (data.data?.rows ?? []).length === 0 ? (
          <EmptyState icon="check" title={tab === 'active' ? 'Активных должников нет' : 'Закрытых долгов нет'} text={tab === 'active' && manage ? 'Долг можно оформить при оплате сессии или кнопкой «+ Долг».' : undefined} />
        ) : (
          (data.data?.rows ?? []).map((d) => {
            const pct = d.amount > 0 ? Math.round(((d.paid + d.writtenOff) / d.amount) * 100) : 0;
            const overdue = d.dueDate && d.remaining > 0 && new Date(d.dueDate) < new Date(todayISO());
            return (
              <div className="item" key={d.customerId} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div className="row">
                  <div className="avatar">{d.name.slice(0, 1).toUpperCase()}</div>
                  <div className="item-main">
                    <div className="item-title">{d.name}</div>
                    {d.phone && <a className="item-sub" href={`tel:${d.phone}`}>{formatPhone(d.phone)}</a>}
                  </div>
                  <div className="item-side">
                    <b className={`num ${d.remaining > 0 ? 'money-out' : 'money-in'}`}>{formatUZS(d.remaining)}</b>
                    <span className="faint" style={{ fontSize: 12 }}>всего {formatUZS(d.amount)}</span>
                  </div>
                  {manage && d.remaining > 0 && (
                    <Menu
                      label={d.name}
                      items={[
                        {
                          label: 'Списать долг',
                          icon: 'undo',
                          danger: true,
                          onClick: async () => {
                            const c = await confirm({
                              title: `Списать ${formatUZS(d.remaining)}?`,
                              message: `Долг «${d.name}» уйдёт в историю и аудит. Ваш лимит списания: ${user?.writeoffLimit === null ? 'без лимита' : formatUZS(user?.writeoffLimit ?? 0)}.`,
                              confirmText: 'Списать',
                              danger: true,
                              reason: { label: 'Причина *', required: true },
                            });
                            if (!c.ok) return;
                            const r = await run(() => api(`/api/debts/customers/${d.customerId}/writeoff`, { method: 'POST', body: { reason: c.reason } }), { success: 'Долг списан' });
                            if (r) reload();
                          },
                        },
                      ]}
                    />
                  )}
                </div>
                <div className="progress mt"><span style={{ width: `${pct}%` }} /></div>
                <div className="row wrap mt" style={{ gap: 6 }}>
                  <span className="muted" style={{ fontSize: 13 }}>Оплачено: {formatUZS(d.paid)} ({pct}%)</span>
                  {d.remaining > 0 ? (d.paid > 0 ? <Badge tone="warning">Частично</Badge> : <Badge tone="danger">Не оплачен</Badge>) : <Badge tone="success">Закрыт</Badge>}
                  {d.remaining > 0 && d.oldestAt && <Badge tone={overdue ? 'danger' : 'neutral'} icon="clock">висит {formatAgeDays(d.oldestAt)}</Badge>}
                  {overdue && <Badge tone="danger">просрочен</Badge>}
                </div>
                <div className="item-sub mt">Внёс: {d.createdBy ?? '—'} · {formatDate(d.lastAt)}</div>
                <div className="item-actions">
                  {manage && d.remaining > 0 && (
                    <Button tone="success" size="sm" icon="cash" onClick={() => setPaying(d)}>
                      Принять оплату
                    </Button>
                  )}
                  <Button tone="secondary" size="sm" icon="history" onClick={() => setHistory(d.customerId)}>
                    История
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {sheet === 'new' && <NewDebtSheet onClose={() => setSheet(null)} onDone={() => { setSheet(null); reload(); }} />}
      {paying && <PaySheet d={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); reload(); }} />}
      {history !== null && <HistorySheet customerId={history} onClose={() => setHistory(null)} onChanged={reload} />}
    </div>
  );
}
