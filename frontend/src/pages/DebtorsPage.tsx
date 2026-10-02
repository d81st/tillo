import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useDebounced, usePolling } from '../shared/hooks';
import { addDays, formatAgeDays, formatAgo, formatDate, formatDateTime, formatPhone, formatUZS, todayISO, TRUST_LABELS } from '../shared/format';
import { Icon, type IconName } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, Menu, Money, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, Toolbar, useAction, useConfirm, useFormError, useToast } from '../shared/ui';
import type { BusinessSettings, CallRow, CreditHistory, DebtHistory, Debtor, TrustStatus } from '../shared/types';
import { CreditSummary, TrustBadge } from '../components/Credit';
import CustomerPicker, { emptyCustomer, type CustomerValue } from '../components/CustomerPicker';
import Approvals, { ReviewBadge } from '../components/Approvals';
import { useSearchParams } from 'react-router-dom';
import { money, phone } from '../shared/validate';

interface DebtorsResp {
  kpi: { activeTotal: number; debtorsCount: number; avgDebt: number };
  rows: Debtor[];
}

function NewDebtSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const { user } = useAuth();
  const settings = usePolling(() => api<BusinessSettings>('/api/settings/business'), 0);
  const [customer, setCustomer] = useState<CustomerValue>({ ...emptyCustomer });
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [due, setDue] = useState('');
  const [override, setOverride] = useState('');
  const card = usePolling(
    () => (customer.customerId ? api<{ limit: number; credit: CreditHistory; trustStatus: TrustStatus }>(`/api/customers/${customer.customerId}`) : Promise.resolve(null)),
    0,
    [customer.customerId],
  );
  const term = settings.data?.debtTermDays ?? 14;
  const c = card.data;
  const over = c && amount ? c.credit.balance + amount > c.limit : false;
  const manager = user?.role === 'owner' || user?.role === 'admin';
  const form = useFormError([
    ['customerName', !customer.customerId && customer.customerName.trim().length < 2 && 'Выберите клиента или впишите имя — минимум 2 буквы'],
    ['phone', !customer.customerId && phone(customer.phone)],
    ['amount', money(amount, 'Укажите сумму долга')],
    ['dueDate', due && due < todayISO() && 'Срок возврата не может быть в прошлом'],
    ['dueDate', due && !manager && due > addDays(todayISO(), term) && `Срок дольше ${term} дн. ставит администратор`],
  ]);
  async function submit() {
    if (!form.valid()) return;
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
            overrideReason: override.trim() || undefined,
          },
        }),
      { success: 'Долг записан', onError: form.handle },
    );
    if (r) onDone();
  }
  return (
    <Sheet title="Записать долг" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Записать" onPrimary={submit} loading={pending} />}>
      <CustomerPicker value={customer} onChange={setCustomer} required error={form.of('customerName', 'customerId')} phoneError={form.of('phone')} />
      {c && (
        <div className={`notice ${c.trustStatus === 'stop' || over ? 'notice-danger' : c.trustStatus === 'watch' ? 'notice-warning' : 'notice-info'}`}>
          <TrustBadge status={c.trustStatus} />
          <span>
            Должен {formatUZS(c.credit.balance)} из лимита {formatUZS(c.limit)}
            {c.credit.currentOverdueDays > 0 ? ` · просрочка ${c.credit.currentOverdueDays} дн.` : ''}
            {over ? ' — сумма превысит лимит' : ''}
          </span>
        </div>
      )}
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="За что">
        <Chips options={(settings.data?.debtReasons ?? []).map((r) => ({ value: r, label: r }))} value={reason} onChange={setReason} />
        <input type="text" value={reason} maxLength={200} placeholder="Или своими словами" onChange={(e) => setReason(e.target.value)} style={{ marginTop: 8 }} />
      </Field>
      <Field label="Вернуть до" error={form.of('dueDate')} hint={due ? undefined : `По умолчанию — через ${term} дн. (${formatDate(addDays(todayISO(), term))})`}>
        <Chips options={[{ value: '', label: `Срок клуба · ${term} дн.` }, { value: addDays(todayISO(), 1), label: 'Завтра' }, { value: addDays(todayISO(), 7), label: '+7 дней' }, { value: addDays(todayISO(), 30), label: '+30 дней' }]} value={due} onChange={setDue} />
        <input type="date" value={due} min={todayISO()} onChange={(e) => setDue(e.target.value)} style={{ marginTop: 8 }} />
      </Field>
      {form.of('debt') && <div className="field-msg">{form.of('debt')}</div>}
      {(form.of('overrideReason') || override) && (
        <Field label="Причина, чтобы всё равно записать *" error={form.of('overrideReason')}>
          <input type="text" value={override} maxLength={200} placeholder="Вернёт в пятницу, ручается брат…" onChange={(e) => setOverride(e.target.value)} />
        </Field>
      )}
    </Sheet>
  );
}

function PaySheet({ d, onClose, onDone }: { d: Pick<Debtor, 'customerId' | 'name' | 'phone' | 'remaining'>; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(d.remaining);
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const over = (amount ?? 0) > d.remaining;
  const form = useFormError([['amount', money(amount, 'Укажите сумму оплаты')]]);
  async function submit() {
    if (over || !form.valid()) return;
    const r = await run(() => api<{ remaining: number; closed: boolean }>(`/api/debts/customers/${d.customerId}/pay`, { method: 'POST', body: { amount: amount ?? 0, method } }), {
      success: (amount ?? 0) >= d.remaining ? 'Долг закрыт' : 'Оплата принята',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet title="Оплата долга" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Принять" tone="success" onPrimary={submit} loading={pending} disabled={over} />}>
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

const EVENT_ICON: Record<string, IconName> = { debt: 'debt', payment: 'check', writeoff: 'undo', correction: 'edit' };

/** Выписка для печати: отдельное окно с таблицей движений */
function printStatement(d: DebtHistory, clubName: string) {
  const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  const rows = d.events
    .map((e) => `<tr><td>${esc(formatDateTime(e.at))}</td><td>${esc(e.title)}${e.user ? `<br><small>${esc(e.user)}</small>` : ''}</td><td class="n">${e.amount > 0 ? '+' : ''}${esc(formatUZS(e.amount))}</td><td class="n">${esc(formatUZS(e.balance))}</td></tr>`)
    .join('');
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Выписка — ${esc(d.customer.name)}</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left;vertical-align:top}.n{text-align:right;white-space:nowrap}small{color:#666}</style>
<h1>Выписка по долгу: ${esc(d.customer.name)}</h1>
<div>${esc(clubName)} · ${esc(formatDateTime(new Date().toISOString()))}${d.customer.phone ? ` · ${esc(formatPhone(d.customer.phone))}` : ''}</div>
<div style="margin-top:8px">Остаток: <b>${esc(formatUZS(d.remaining))}</b>${d.dueDate ? ` · срок возврата ${esc(formatDate(d.dueDate))}` : ''}</div>
<table><thead><tr><th>Дата</th><th>Операция</th><th class="n">Сумма</th><th class="n">Остаток</th></tr></thead><tbody>${rows}</tbody></table>`);
  w.document.close();
  // Встроенный <script> в окне выписки запрещён политикой безопасности (CSP) — печать вызываем отсюда
  w.focus();
  w.print();
}

function HistorySheet({ customerId, onClose, onChanged }: { customerId: number; onClose: () => void; onChanged: () => void }) {
  const { can, user } = useAuth();
  const { summary } = useSummary();
  const confirm = useConfirm();
  const { run } = useAction();
  const manager = user?.role === 'owner' || user?.role === 'admin';
  const h = usePolling(() => api<DebtHistory>(`/api/debts/customers/${customerId}`), 0, [customerId]);
  const d = h.data;
  const [correcting, setCorrecting] = useState<{ debtId: number; max: number; title: string } | null>(null);
  const changed = () => {
    h.refresh();
    onChanged();
  };
  return (
    <Sheet title={d ? d.customer.name : 'Кредитная история'} onClose={onClose}>
      {!d ? (
        <Skeleton lines={5} />
      ) : (
        <>
          <CreditSummary credit={d.credit} limit={d.limit} status={d.customer.trustStatus} />
          {d.customer.guarantor && (
            <div className="notice notice-info">
              <Icon name="users" size={20} />
              <span>
                Поручитель: <b>{d.customer.guarantor.name}</b>
                {d.customer.guarantor.phone ? ` · ${formatPhone(d.customer.guarantor.phone)}` : ''} · {TRUST_LABELS[d.customer.guarantor.trustStatus]}
              </span>
            </div>
          )}
          <div className="row-between">
            <b>Журнал</b>
            <Button tone="ghost" size="sm" icon="printer" onClick={() => printStatement(d, summary?.club.name ?? '')}>
              Выписка
            </Button>
          </div>
          <div className="muted" style={{ fontSize: 13 }}>Записи журнала не удаляются и не меняются: ошибку исправляют новой записью с причиной.</div>
          <div className="lines">
            {[...d.events].reverse().map((e) => {
              const items = [];
              if (e.type === 'payment' && e.canVoid && can('session.void')) {
                items.push({
                  label: 'Отменить ошибочную оплату',
                  icon: 'undo' as const,
                  danger: true,
                  onClick: async () => {
                    const c = await confirm({ title: 'Отменить оплату?', message: `${formatUZS(-e.amount)} вернётся в долг. В журнале появится запись с причиной.`, confirmText: 'Отменить оплату', danger: true, reason: { label: 'Причина', required: true } });
                    if (!c.ok) return;
                    const r = await run(() => api(`/api/debts/payments/${e.paymentId}/void`, { method: 'POST', body: { reason: c.reason } }), { success: 'Оплата отменена' });
                    if (r) changed();
                  },
                });
              }
              if (e.type === 'debt' && (e.debtRemaining ?? 0) > 0 && manager) {
                items.push({ label: 'Исправить сумму', icon: 'edit' as const, onClick: () => setCorrecting({ debtId: e.debtId, max: e.debtRemaining ?? 0, title: e.title }) });
              }
              return (
                <div className="line" key={e.id}>
                  <span className="line-label">
                    <Icon name={EVENT_ICON[e.type] ?? 'debt'} size={16} />
                    <span>
                      {e.title}
                      {e.review && (
                        <span style={{ display: 'block', marginTop: 4 }}>
                          <ReviewBadge status={e.review.status} />
                          {e.review.status === 'disputed' && e.review.note ? <small className="money-out"> {e.review.note}</small> : null}
                          {e.review.status === 'approved' && e.review.by ? <small> · {e.review.by}</small> : null}
                        </span>
                      )}
                      <small style={{ display: 'block' }}>
                        {formatDateTime(e.at)}
                        {e.user ? ` · ${e.user}` : ''} · остаток {formatUZS(e.balance)}
                      </small>
                    </span>
                  </span>
                  <span className="line-value">
                    <Money value={e.amount} tone={e.amount > 0 ? 'out' : 'in'} signed />
                  </span>
                  {items.length > 0 && <Menu label="Операция" items={items} />}
                </div>
              );
            })}
          </div>
        </>
      )}
      {correcting && (
        <CorrectSheet
          {...correcting}
          onClose={() => setCorrecting(null)}
          onDone={() => {
            setCorrecting(null);
            changed();
          }}
        />
      )}
    </Sheet>
  );
}

/** Исправление ошибочного долга: только уменьшение и только с причиной — в журнале встречная запись */
function CorrectSheet({ debtId, max, title, onClose, onDone }: { debtId: number; max: number; title: string; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const tooMuch = (amount ?? 0) > max;
  const form = useFormError([
    ['amount', money(amount, 'Укажите, на сколько уменьшить долг')],
    ['reason', reason.trim().length < 3 && 'Укажите причину исправления — минимум 3 символа'],
  ]);
  async function submit() {
    if (tooMuch || !form.valid()) return;
    const r = await run(() => api(`/api/debts/${debtId}/correct`, { method: 'POST', body: { amount: amount ?? 0, reason: reason.trim() } }), { success: 'Долг исправлен', onError: form.handle });
    if (r) onDone();
  }
  return (
    <Sheet title="Исправить долг" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Исправить" onPrimary={submit} loading={pending} disabled={tooMuch} />}>
      <div className="muted">{title}. Старая запись останется в журнале, рядом появится исправление с вашей причиной.</div>
      <Field label="На сколько уменьшить *" hint={`Не больше остатка: ${formatUZS(max)}`} error={tooMuch ? 'Больше остатка долга' : form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} autoFocus />
      </Field>
      <Chips options={[{ value: max, label: 'Весь остаток' }]} value={amount} onChange={setAmount} />
      <Field label="Причина *" error={form.of('reason')}>
        <input type="text" value={reason} maxLength={200} placeholder="Ошиблись в сумме / записали не тому" onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Sheet>
  );
}

function reminderText(r: CallRow, club: string) {
  return `Здравствуйте, ${r.name}! Напоминаем о долге ${formatUZS(r.balance)} в «${club}». Срок возврата был ${formatDate(r.dueDate)}. Спасибо!`;
}

/** Кому позвонить сегодня: срок наступил или прошёл */
function CallsList({ onHistory, onPay }: { onHistory: (id: number) => void; onPay: (r: CallRow) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const data = usePolling(() => api<{ clubName: string; rows: CallRow[] }>('/api/debts/calls'), 60000);
  usePageRefresh(data.refresh);
  const mark = (id: number, channel: 'call' | 'sms') => {
    if (can('debts.manage')) api(`/api/debts/customers/${id}/reminded`, { method: 'POST', body: { channel } }).then(data.refresh).catch(() => {});
  };
  if (data.error) return <ErrorState message={data.error} onRetry={data.refresh} />;
  if (!data.data) return <Skeleton lines={4} />;
  const rows = data.data.rows;
  if (rows.length === 0) return <EmptyState icon="check" title="Звонить некому" text="Ни у кого не наступил срок возврата." />;
  return (
    <div className="list">
      {rows.map((r) => {
        const text = reminderText(r, data.data!.clubName);
        return (
          <div className="item" key={r.customerId} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row">
              <div className="avatar">{r.name.slice(0, 1).toUpperCase()}</div>
              <button type="button" className="item-main" style={{ textAlign: 'left' }} onClick={() => onHistory(r.customerId)}>
                <div className="item-title">{r.name}</div>
                <div className="item-sub">{r.phone ? formatPhone(r.phone) : 'без телефона'}</div>
              </button>
              <div className="item-side">
                <b className="num money-out">{formatUZS(r.balance)}</b>
                <span className="faint" style={{ fontSize: 12 }}>срок {formatDate(r.dueDate)}</span>
              </div>
            </div>
            <div className="row wrap mt" style={{ gap: 6 }}>
              {r.overdueDays > 0 ? <Badge tone="danger" icon="clock">просрочка {r.overdueDays} дн.</Badge> : <Badge tone="warning">срок сегодня</Badge>}
              {r.trustStatus !== 'normal' && <TrustBadge status={r.trustStatus} />}
              <span className="muted" style={{ fontSize: 13 }}>
                {r.lastReminderAt ? `напоминали ${formatAgo(Date.now() - new Date(r.lastReminderAt).getTime())}` : 'ещё не напоминали'}
                {r.lastPaymentAt ? ` · платил ${formatDate(r.lastPaymentAt)}` : ''}
              </span>
            </div>
            <div className="item-actions" style={{ flexWrap: 'wrap' }}>
              {r.phone && (
                <>
                  <a className="btn btn-success btn-sm" style={{ textDecoration: 'none' }} href={`tel:${r.phone}`} onClick={() => mark(r.customerId, 'call')}>
                    <Icon name="phone" size={16} /> Позвонить
                  </a>
                  <a className="btn btn-secondary btn-sm" style={{ textDecoration: 'none' }} href={`sms:${r.phone}?&body=${encodeURIComponent(text)}`} onClick={() => mark(r.customerId, 'sms')}>
                    <Icon name="send" size={16} /> SMS
                  </a>
                </>
              )}
              <Button
                tone="ghost"
                size="sm"
                icon="copy"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text);
                    toast.success('Текст напоминания скопирован');
                  } catch {
                    toast.error('Не удалось скопировать');
                  }
                }}
              >
                Текст
              </Button>
              {can('debts.manage') && (
                <Button tone="ghost" size="sm" icon="cash" onClick={() => onPay(r)}>
                  Оплата
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function DebtorsPage() {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const { refresh: refreshSummary } = useSummary();
  type Tab = 'approve' | 'calls' | 'active' | 'closed';
  const [params, setParams] = useSearchParams();
  const canApprove = can('debts.approve');
  const tab: Tab = (['approve', 'calls', 'active', 'closed'] as Tab[]).includes(params.get('tab') as Tab) && (params.get('tab') !== 'approve' || canApprove) ? (params.get('tab') as Tab) : 'active';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const { summary } = useSummary();
  const unapproved = summary?.debts.unapprovedCount ?? 0;
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('amount');
  const dq = useDebounced(q, 300);
  const data = usePolling(() => api<DebtorsResp>(`/api/debts/debtors?status=${tab === 'closed' ? 'closed' : 'active'}&sort=${sort}&q=${encodeURIComponent(dq)}`), 30000, [tab, sort, dq]);
  const [sheet, setSheet] = useState<'new' | null>(null);
  const [paying, setPaying] = useState<Pick<Debtor, 'customerId' | 'name' | 'phone' | 'remaining'> | null>(null);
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
        <Chips value={tab} onChange={setTab} options={[
          ...(canApprove ? [{ value: 'approve' as Tab, label: unapproved ? `Утвердить · ${unapproved}` : 'Утвердить' }] : []),
          { value: 'calls' as Tab, label: 'Позвонить' },
          { value: 'active' as Tab, label: 'Активные' },
          { value: 'closed' as Tab, label: 'Закрытые' },
        ]} />
        {(tab === 'active' || tab === 'closed') && <div className="filter-row">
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
        </div>}
      </div>

      {tab === 'approve' && (
        <div className="mt">
          <Approvals onHistory={setHistory} />
        </div>
      )}
      {tab === 'calls' && (
        <div className="mt">
          <CallsList onHistory={setHistory} onPay={(r) => setPaying({ customerId: r.customerId, name: r.name, phone: r.phone, remaining: r.balance })} />
        </div>
      )}
      {(tab === 'active' || tab === 'closed') && data.error && <div className="mt"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      {(tab === 'active' || tab === 'closed') && <div className="list mt">
        {data.loading && !data.data ? (
          <Skeleton lines={5} />
        ) : (data.data?.rows ?? []).length === 0 ? (
          <EmptyState icon="check" title={tab === 'active' ? 'Активных должников нет' : 'Закрытых долгов нет'} text={tab === 'active' && manage ? 'Запишите долг кнопкой «+ Долг».' : undefined} />
        ) : (
          (data.data?.rows ?? []).map((d) => {
            const pct = d.amount > 0 ? Math.round(((d.paid + d.writtenOff) / d.amount) * 100) : 0;
            const overdue = d.dueDate && d.remaining > 0 && new Date(d.dueDate) < new Date(todayISO());
            return (
              <div className="item" key={d.customerId} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div className="row">
                  <div className="avatar hide-narrow">{d.name.slice(0, 1).toUpperCase()}</div>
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
                  {d.paid > 0 && (d.unapproved > 0 ? <Badge tone="warning" icon="clock">не утверждено: {d.unapproved}</Badge> : <Badge tone="success" icon="check">утверждено</Badge>)}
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
      </div>}

      {sheet === 'new' && <NewDebtSheet onClose={() => setSheet(null)} onDone={() => { setSheet(null); reload(); }} />}
      {paying && <PaySheet d={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); reload(); }} />}
      {history !== null && <HistorySheet customerId={history} onClose={() => setHistory(null)} onChanged={reload} />}
    </div>
  );
}
