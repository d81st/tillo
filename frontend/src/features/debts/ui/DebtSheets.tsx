import { useState } from 'react';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { addDays, formatDate, formatDateTime, formatPhone, formatUZS, todayISO } from '../../../shared/format';
import { Icon, type IconName } from '../../../shared/icons';
import { useSummary } from '../../../shared/summary';
import { Button, Chips, Field, Menu, Money, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, fieldMsg, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, miniStat, statGrid, useAction, useConfirm, useFormError } from '../../../shared/ui/index';
import type { BusinessSettings, CreditHistory, DebtHistory, Debtor, TrustStatus } from '../../../shared/types';
import { TrustBadge } from './Credit';
import CustomerPicker, { emptyCustomer, type CustomerValue } from '../../customers/ui/CustomerPicker';
import { ReviewBadge } from './Approvals';
import { money, phone } from '../../../shared/validate';
import DatePicker from '../../../shared/DatePicker';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';

/** Окна по долгам клиента: записать долг, принять оплату, журнал (история), исправление записи */

export function NewDebtSheet({ initial, onClose, onDone }: { initial?: CustomerValue; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const { user } = useAuth();
  const settings = usePolling(() => api<BusinessSettings>('/api/settings/business'), 0);
  const [customer, setCustomer] = useState<CustomerValue>(initial ?? { ...emptyCustomer });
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
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <CustomerPicker value={customer} onChange={setCustomer} required error={form.of('customerName', 'customerId')} phoneError={form.of('phone')} />
      {c && (
        <Alert variant={c.trustStatus === 'stop' || over ? 'danger' : c.trustStatus === 'watch' ? 'warning' : 'info'}>
          <TrustBadge status={c.trustStatus} />
          <span>
            Должен {formatUZS(c.credit.balance)} из лимита {formatUZS(c.limit)}
            {c.credit.currentOverdueDays > 0 ? ` · просрочка ${c.credit.currentOverdueDays} дн.` : ''}
            {over ? ' — сумма превысит лимит' : ''}
          </span>
        </Alert>
      )}
      <Field label="За что">
        <Chips options={(settings.data?.debtReasons ?? []).map((r) => ({ value: r, label: r }))} value={reason} onChange={setReason} />
        <Input type="text" value={reason} maxLength={200} placeholder="Или своими словами" onChange={(e) => setReason(e.target.value)} style={{ marginTop: 8 }} />
      </Field>
      <Field label="Вернуть до" error={form.of('dueDate')} hint={due ? undefined : `По умолчанию — через ${term} дн. (${formatDate(addDays(todayISO(), term))})`}>
        <Chips options={[{ value: '', label: `Срок клуба · ${term} дн.` }, { value: addDays(todayISO(), 1), label: 'Завтра' }, { value: addDays(todayISO(), 7), label: '+7 дней' }, { value: addDays(todayISO(), 30), label: '+30 дней' }]} value={due} onChange={setDue} />
        <div style={{ marginTop: 8 }}>
          <DatePicker value={due} min={todayISO()} onChange={setDue} placeholder="Своя дата" ariaLabel="Вернуть до" invalid={!!form.of('dueDate')} />
        </div>
      </Field>
      {form.of('debt') && <div className={fieldMsg}>{form.of('debt')}</div>}
      {(form.of('overrideReason') || override) && (
        <Field label="Причина, чтобы всё равно записать *" error={form.of('overrideReason')}>
          <Input type="text" value={override} maxLength={200} placeholder="Вернёт в пятницу, ручается брат…" onChange={(e) => setOverride(e.target.value)} />
        </Field>
      )}
    </Sheet>
  );
}

export function PaySheet({ d, onClose, onDone }: { d: Pick<Debtor, 'customerId' | 'name' | 'phone' | 'remaining'>; onClose: () => void; onDone: () => void }) {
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
      <Card className="px-3 py-2.5">
        <div className={itemTitle}>{d.name}</div>
        {d.phone && <div className={itemSub}>{formatPhone(d.phone)}</div>}
        <div className="mt-3 text-money-out print:text-black" style={{ fontWeight: 700 }}>Остаток: {formatUZS(d.remaining)}</div>
      </Card>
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
export function printStatement(d: DebtHistory, clubName: string) {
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

export function HistorySheet({ customerId, onClose, onChanged }: { customerId: number; onClose: () => void; onChanged: () => void }) {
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
    <Sheet title={d ? `История долгов · ${d.customer.name}` : 'История долгов'} onClose={onClose}>
      {!d ? (
        <Skeleton lines={5} />
      ) : (
        <>
          {/* Только журнал: сводка и подробности о клиенте — в его карточке */}
          <div className={statGrid}>
            <div className={miniStat}>
              <span>Брал всего</span>
              <b className="tabular-nums">{formatUZS(d.total)}</b>
            </div>
            <div className={miniStat}>
              <span>Вернул</span>
              <b className="tabular-nums text-money-in print:text-black">{formatUZS(d.paid)}</b>
            </div>
            <div className={miniStat}>
              <span>Осталось</span>
              <b className={`tabular-nums ${d.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(d.remaining)}</b>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <b>Все записи · {d.events.length}</b>
            <Button tone="ghost" size="sm" icon="printer" onClick={() => printStatement(d, summary?.club.name ?? '')}>
              Выписка
            </Button>
          </div>
          <div className="text-muted-foreground" style={{ fontSize: 13 }}>Записи журнала не удаляются и не меняются: ошибку исправляют новой записью с причиной.</div>
          <div className={lineStack}>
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
                <div {...lineRow()} key={e.id}>
                  <span className={lineLabel}>
                    <Icon name={EVENT_ICON[e.type] ?? 'debt'} size={16} />
                    <span>
                      {e.title}
                      {e.review && (
                        <span style={{ display: 'block', marginTop: 4 }}>
                          <ReviewBadge status={e.review.status} />
                          {e.review.status === 'disputed' && e.review.note ? <small className="text-money-out print:text-black"> {e.review.note}</small> : null}
                          {e.review.status === 'approved' && e.review.by ? <small> · {e.review.by}</small> : null}
                        </span>
                      )}
                      <small style={{ display: 'block' }}>
                        {formatDateTime(e.at)}
                        {e.user ? ` · ${e.user}` : ''} · остаток {formatUZS(e.balance)}
                      </small>
                    </span>
                  </span>
                  <span className={lineValue}>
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
export function CorrectSheet({ debtId, max, title, onClose, onDone }: { debtId: number; max: number; title: string; onClose: () => void; onDone: () => void }) {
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
      <div className="text-muted-foreground">{title}. Старая запись останется в журнале, рядом появится исправление с вашей причиной.</div>
      <Field label="На сколько уменьшить *" hint={`Не больше остатка: ${formatUZS(max)}`} error={tooMuch ? 'Больше остатка долга' : form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} autoFocus />
      </Field>
      <Chips options={[{ value: max, label: 'Весь остаток' }]} value={amount} onChange={setAmount} />
      <Field label="Причина *" error={form.of('reason')}>
        <Input type="text" value={reason} maxLength={200} placeholder="Ошиблись в сумме / записали не тому" onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Sheet>
  );
}
