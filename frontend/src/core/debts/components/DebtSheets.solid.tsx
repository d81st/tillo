/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show } from 'solid-js';
import { addDays, formatDate, formatDateTime, formatPhone, formatUZS, todayISO } from '../../../shared/format';
import type { IconName } from '../../../shared/icon-paths';
import type { TrustStatus } from '../../../shared/types';
import { money, phone } from '../../../shared/validate';
import CustomerPicker from '../../customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '../../customers/customers.value';
import type { CreditHistory } from '../../customers/customers.types';
import * as customersApi from '../../customers/customers.api';
import type { BusinessSettings } from '../../settings/settings.types';
import * as settingsApi from '../../settings/settings.api';
import DatePicker from '../../../solid/shared/DatePicker.solid';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { useSummary } from '../../../solid/shared/summary';
import { Alert, Card, Input } from '../../../solid/components/ui/parts.solid';
import { Button, Chips, Field, Menu, Money, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, fieldMsg, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, miniStat, statGrid, useAction, useConfirm, useFormError, type MenuItem } from '../../../solid/shared/ui';
import type { DebtHistory, Debtor } from '../debts.types';
import { printStatement } from '../debts.print';
import { ReviewBadge } from './Approvals.solid';
import { TrustBadge } from './TrustBadge.solid';
import * as debtsApi from '../debts.api';

/** Окна по долгам клиента (как DebtSheets.tsx): записать долг, принять оплату, журнал (история), исправление записи */

type CardInfo = { limit: number; credit: CreditHistory; trustStatus: TrustStatus };

export function NewDebtSheet(props: { initial?: CustomerValue; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const { user } = useAuth();
  const settings = createLiveQuery({ fetch: () => settingsApi.getBusiness<BusinessSettings>() });
  const [customer, setCustomer] = createSignal<CustomerValue>(props.initial ?? { ...emptyCustomer });
  const [amount, setAmount] = createSignal<number | null>(null);
  const [reason, setReason] = createSignal('');
  const [due, setDue] = createSignal('');
  const [override, setOverride] = createSignal('');
  // Долг и лимит выбранного клиента — живые (темы debts, customers): долг, записанный на кассе только что, уже учтён
  const card = createLiveQuery({
    source: () => customer().customerId ?? null,
    fetch: (id) => (id ? customersApi.getCustomer<CardInfo>(id) : Promise.resolve(null)),
    topics: ['debts', 'customers'],
  });
  const term = () => settings.data()?.debtTermDays ?? 14;
  const c = () => card.data();
  const over = () => (c() && amount() ? c()!.credit.balance + amount()! > c()!.limit : false);
  const manager = () => user()?.role === 'owner' || user()?.role === 'admin';
  const form = useFormError(() => [
    ['customerName', !customer().customerId && customer().customerName.trim().length < 2 && 'Выберите клиента или впишите имя — минимум 2 буквы'],
    ['phone', !customer().customerId && phone(customer().phone)],
    ['amount', money(amount(), 'Укажите сумму долга')],
    ['dueDate', due() && due() < todayISO() && 'Срок возврата не может быть в прошлом'],
    ['dueDate', due() && !manager() && due() > addDays(todayISO(), term()) && `Срок дольше ${term()} дн. ставит администратор`],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const cu = customer();
    const r = await run(
      () =>
        debtsApi.createDebt({
          customerId: cu.customerId,
          customerName: cu.customerId ? undefined : cu.customerName.trim(),
          phone: cu.customerId ? undefined : cu.phone || undefined,
          amount: amount() ?? 0,
          reason: reason().trim(),
          dueDate: due() || undefined,
          overrideReason: override().trim() || undefined,
        }),
      { success: 'Долг записан', onError: form.handle },
    );
    if (r) props.onDone();
  }
  return (
    <Sheet title="Записать долг" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Записать" onPrimary={() => void submit()} loading={pending()} />}>
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} />
      </Field>
      <CustomerPicker value={customer()} onChange={setCustomer} required error={form.of('customerName', 'customerId')} phoneError={form.of('phone')} />
      <Show when={c()}>
        {(x) => (
          <Alert variant={x().trustStatus === 'stop' || over() ? 'danger' : x().trustStatus === 'watch' ? 'warning' : 'info'}>
            <TrustBadge status={x().trustStatus} />
            <span>
              Должен {formatUZS(x().credit.balance)} из лимита {formatUZS(x().limit)}
              {x().credit.currentOverdueDays > 0 ? ` · просрочка ${x().credit.currentOverdueDays} дн.` : ''}
              {over() ? ' — сумма превысит лимит' : ''}
            </span>
          </Alert>
        )}
      </Show>
      <Field label="За что">
        <Chips options={(settings.data()?.debtReasons ?? []).map((r) => ({ value: r, label: r }))} value={reason()} onChange={setReason} />
        <Input type="text" value={reason()} maxLength={200} placeholder="Или своими словами" onInput={(e) => setReason(e.currentTarget.value)} style={{ 'margin-top': '8px' }} />
      </Field>
      <Field label="Вернуть до" error={form.of('dueDate')} hint={due() ? undefined : `По умолчанию — через ${term()} дн. (${formatDate(addDays(todayISO(), term()))})`}>
        <Chips
          options={[
            { value: '', label: `Срок клуба · ${term()} дн.` },
            { value: addDays(todayISO(), 1), label: 'Завтра' },
            { value: addDays(todayISO(), 7), label: '+7 дней' },
            { value: addDays(todayISO(), 30), label: '+30 дней' },
          ]}
          value={due()}
          onChange={setDue}
        />
        <div style={{ 'margin-top': '8px' }}>
          <DatePicker value={due()} min={todayISO()} onChange={setDue} placeholder="Своя дата" ariaLabel="Вернуть до" invalid={!!form.of('dueDate')} />
        </div>
      </Field>
      <Show when={form.of('debt')}>
        <div class={fieldMsg}>{form.of('debt')}</div>
      </Show>
      <Show when={form.of('overrideReason') || override()}>
        <Field label="Причина, чтобы всё равно записать *" error={form.of('overrideReason')}>
          <Input type="text" value={override()} maxLength={200} placeholder="Вернёт в пятницу, ручается брат…" onInput={(e) => setOverride(e.currentTarget.value)} />
        </Field>
      </Show>
    </Sheet>
  );
}

export function PaySheet(props: { d: Pick<Debtor, 'customerId' | 'name' | 'phone' | 'remaining'>; onClose: () => void; onDone: () => void }) {
  const d = props.d;
  const { run, pending } = useAction();
  const [amount, setAmount] = createSignal<number | null>(d.remaining);
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const over = () => (amount() ?? 0) > d.remaining;
  const form = useFormError(() => [['amount', money(amount(), 'Укажите сумму оплаты')]]);
  async function submit() {
    if (over() || !form.valid()) return;
    const r = await run(() => debtsApi.payDebt<{ remaining: number; closed: boolean }>(d.customerId, { amount: amount() ?? 0, method: method() }), {
      success: (amount() ?? 0) >= d.remaining ? 'Долг закрыт' : 'Оплата принята',
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet title="Оплата долга" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Принять" tone="success" onPrimary={() => void submit()} loading={pending()} disabled={over()} />}>
      <Card class="px-3 py-2.5">
        <div class={itemTitle}>{d.name}</div>
        <Show when={d.phone}>
          <div class={itemSub}>{formatPhone(d.phone)}</div>
        </Show>
        <div class="mt-3 text-money-out print:text-black" style={{ 'font-weight': 700 }}>
          Остаток: {formatUZS(d.remaining)}
        </div>
      </Card>
      <Field label="Сумма *" error={over() ? 'Больше остатка долга' : form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} />
      </Field>
      <Chips
        options={[
          { value: d.remaining, label: 'Весь остаток' },
          { value: Math.ceil(d.remaining / 2 / 100) * 100, label: 'Половина' },
        ]}
        value={amount()}
        onChange={setAmount}
      />
      <Field label="Способ оплаты *">
        <Segmented
          block
          value={method()}
          onChange={setMethod}
          options={[
            { value: 'cash', label: 'Наличные' },
            { value: 'card', label: 'Карта' },
          ]}
        />
      </Field>
    </Sheet>
  );
}

const EVENT_ICON: Record<string, IconName> = { debt: 'debt', payment: 'check', writeoff: 'undo', correction: 'edit' };

/** Журнал долгов клиента. Живой (тема debts): оплата, принятая на кассе, появляется в открытом журнале сразу */
export function HistorySheet(props: { customerId: number; onClose: () => void; onChanged: () => void }) {
  const { can, user } = useAuth();
  const summary = useSummary();
  const confirm = useConfirm();
  const { run } = useAction();
  const manager = () => user()?.role === 'owner' || user()?.role === 'admin';
  const h = createLiveQuery({ source: () => props.customerId, fetch: (id) => debtsApi.customerLedger<DebtHistory>(id), topics: ['debts'] });
  const d = () => h.data();
  const events = createMemo(() => [...(d()?.events ?? [])].reverse());
  const [correcting, setCorrecting] = createSignal<{ debtId: number; max: number; title: string } | null>(null);
  const changed = () => {
    void h.refresh();
    props.onChanged();
  };
  const menuFor = (e: DebtHistory['events'][number]): MenuItem[] => {
    const items: MenuItem[] = [];
    if (e.type === 'payment' && e.canVoid && can('session.void')) {
      items.push({
        label: 'Отменить ошибочную оплату',
        icon: 'undo',
        danger: true,
        onClick: async () => {
          const c = await confirm({ title: 'Отменить оплату?', message: `${formatUZS(-e.amount)} вернётся в долг. В журнале появится запись с причиной.`, confirmText: 'Отменить оплату', danger: true, reason: { label: 'Причина', required: true } });
          if (!c.ok) return;
          const r = await run(() => debtsApi.voidPayment(e.paymentId!, { reason: c.reason }), { success: 'Оплата отменена' });
          if (r) changed();
        },
      });
    }
    if (e.type === 'debt' && (e.debtRemaining ?? 0) > 0 && manager()) {
      items.push({ label: 'Исправить сумму', icon: 'edit', onClick: () => setCorrecting({ debtId: e.debtId, max: e.debtRemaining ?? 0, title: e.title }) });
    }
    return items;
  };
  return (
    <Sheet title={d() ? `История долгов · ${d()!.customer.name}` : 'История долгов'} onClose={props.onClose}>
      <Show when={d()} fallback={<Skeleton lines={5} />}>
        {(x) => (
          <>
            {/* Только журнал: сводка и подробности о клиенте — в его карточке */}
            <div class={statGrid}>
              <div class={miniStat}>
                <span>Брал всего</span>
                <b class="tabular-nums">{formatUZS(x().total)}</b>
              </div>
              <div class={miniStat}>
                <span>Вернул</span>
                <b class="tabular-nums text-money-in print:text-black">{formatUZS(x().paid)}</b>
              </div>
              <div class={miniStat}>
                <span>Осталось</span>
                <b class={`tabular-nums ${x().remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(x().remaining)}</b>
              </div>
            </div>
            <div class="flex items-center justify-between gap-2">
              <b>Все записи · {x().events.length}</b>
              <Button tone="ghost" size="sm" icon="printer" onClick={() => printStatement(JSON.parse(JSON.stringify(x())) as DebtHistory, summary()?.business.name ?? '')}>
                Выписка
              </Button>
            </div>
            <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
              Записи журнала не удаляются и не меняются: ошибку исправляют новой записью с причиной.
            </div>
            <div class={lineStack}>
              <For each={events()}>
                {(e) => (
                  <div {...lineRow()}>
                    <span class={lineLabel}>
                      <Icon name={EVENT_ICON[e.type] ?? 'debt'} size={16} />
                      <span>
                        {e.title}
                        <Show when={e.review}>
                          {(rv) => (
                            <span style={{ display: 'block', 'margin-top': '4px' }}>
                              <ReviewBadge status={rv().status} />
                              <Show when={rv().status === 'disputed' && rv().note}>
                                <small class="text-money-out print:text-black"> {rv().note}</small>
                              </Show>
                              <Show when={rv().status === 'approved' && rv().by}>
                                <small> · {rv().by}</small>
                              </Show>
                            </span>
                          )}
                        </Show>
                        <small style={{ display: 'block' }}>
                          {formatDateTime(e.at)}
                          {e.user ? ` · ${e.user}` : ''} · остаток {formatUZS(e.balance)}
                        </small>
                      </span>
                    </span>
                    <span class={lineValue}>
                      <Money value={e.amount} tone={e.amount > 0 ? 'out' : 'in'} signed />
                    </span>
                    <Show when={menuFor(e).length > 0}>
                      <Menu label="Операция" items={menuFor(e)} />
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </>
        )}
      </Show>
      <Show when={correcting()}>
        {(cr) => (
          <CorrectSheet
            debtId={cr().debtId}
            max={cr().max}
            title={cr().title}
            onClose={() => setCorrecting(null)}
            onDone={() => {
              setCorrecting(null);
              changed();
            }}
          />
        )}
      </Show>
    </Sheet>
  );
}

/** Исправление ошибочного долга: только уменьшение и только с причиной — в журнале встречная запись */
export function CorrectSheet(props: { debtId: number; max: number; title: string; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = createSignal<number | null>(null);
  const [reason, setReason] = createSignal('');
  const tooMuch = () => (amount() ?? 0) > props.max;
  const form = useFormError(() => [
    ['amount', money(amount(), 'Укажите, на сколько уменьшить долг')],
    ['reason', reason().trim().length < 3 && 'Укажите причину исправления — минимум 3 символа'],
  ]);
  async function submit() {
    if (tooMuch() || !form.valid()) return;
    const r = await run(() => debtsApi.correctDebt(props.debtId, { amount: amount() ?? 0, reason: reason().trim() }), { success: 'Долг исправлен', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet title="Исправить долг" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Исправить" onPrimary={() => void submit()} loading={pending()} disabled={tooMuch()} />}>
      <div class="text-muted-foreground">{props.title}. Старая запись останется в журнале, рядом появится исправление с вашей причиной.</div>
      <Field label="На сколько уменьшить *" hint={`Не больше остатка: ${formatUZS(props.max)}`} error={tooMuch() ? 'Больше остатка долга' : form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} autofocus />
      </Field>
      <Chips options={[{ value: props.max, label: 'Весь остаток' }]} value={amount()} onChange={setAmount} />
      <Field label="Причина *" error={form.of('reason')}>
        <Input type="text" value={reason()} maxLength={200} placeholder="Ошиблись в сумме / записали не тому" onInput={(e) => setReason(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
