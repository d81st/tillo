import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { useDebounced, usePolling } from '../../shared/hooks';
import { formatDateTime, formatPhone, formatUZS } from '../../shared/format';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, MoneyInput, Menu, SearchBox, Sheet, SheetActions, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError, type MenuItem } from '../../shared/ui';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../core/customers';
import { PaymentPicker, buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '../../core/payments';
import { __UPPER___STATUS_LABELS, type __PASCAL__Item, type __PASCAL__Status } from './__KEY__.types';
import * as __KEY__Api from './__KEY__.api';

const TONES: Record<__PASCAL__Status, 'info' | 'warning' | 'success' | 'neutral'> = { new: 'info', in_work: 'warning', done: 'success', cancelled: 'neutral' };

/** __LABEL__: список записей, создание и правка, статус, оплата в общую кассу */
export default function __PASCAL__Page() {
  const { can } = useAuth();
  const manage = can('__KEY__.manage');
  const payRight = can('__KEY__.pay');
  const [status, setStatus] = useState<__PASCAL__Status | ''>('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 300);
  const data = usePolling(() => __KEY__Api.list(status || undefined, q || undefined), 0, [status, q]);
  const [edit, setEdit] = useState<__PASCAL__Item | 'new' | null>(null);
  const [payFor, setPayFor] = useState<__PASCAL__Item | null>(null);
  const { run } = useAction();
  const d = data.data;

  const change = async (it: __PASCAL__Item, s: __PASCAL__Status) => {
    const r = await run(() => __KEY__Api.setStatus(it.id, s), { success: `«${it.title}»: ${__UPPER___STATUS_LABELS[s].toLowerCase()}` });
    if (r) data.refresh();
  };
  const menu = (it: __PASCAL__Item): MenuItem[] => [
    ...(manage ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => setEdit(it) }] : []),
    ...(manage && it.status === 'new' ? [{ label: 'В работу', icon: 'play' as const, onClick: () => change(it, 'in_work') }] : []),
    ...(manage && (it.status === 'new' || it.status === 'in_work') ? [{ label: 'Готово', icon: 'check' as const, onClick: () => change(it, 'done') }] : []),
    ...(manage && it.status !== 'cancelled' && it.settled === 0 ? [{ label: 'Отменить', icon: 'close' as const, danger: true, onClick: () => change(it, 'cancelled') }] : []),
  ];

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        {manage && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')}>
            Запись
          </Button>
        )}
      </Toolbar>
      <Chips
        scroll
        value={status}
        onChange={setStatus}
        options={[{ value: '', label: 'Все' }, ...(Object.keys(__UPPER___STATUS_LABELS) as __PASCAL__Status[]).map((s) => ({ value: s, label: __UPPER___STATUS_LABELS[s] }))]}
      />
      <div className="mt-3">
        <SearchBox value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Название или клиент" />
      </div>
      {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
      {!d ? (
        <div className="mt-3"><Skeleton card lines={4} /></div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-muted-foreground">
            <span>В работе: <b className="text-foreground">{d.open}</b></span>
            <span>К оплате: <b className="text-foreground tabular-nums">{formatUZS(d.unpaid)}</b></span>
          </div>
          <div className={cardList}>
            {d.items.length === 0 ? (
              <EmptyState icon="inbox" title="Записей нет" text={manage ? 'Добавьте первую кнопкой «+ Запись».' : undefined} />
            ) : (
              d.items.map((it) => {
                const left = it.amount - it.settled;
                return (
                  <div {...cardItem()} key={it.id}>
                    <div className={itemMain}>
                      <div className={itemTitle}>{it.title}</div>
                      <div className={itemSub}>
                        {it.customerName ? `${it.customerName}${it.customerPhone ? ` · ${formatPhone(it.customerPhone)}` : ''} · ` : ''}
                        {formatDateTime(it.createdAt)}
                      </div>
                    </div>
                    <div className={itemSide}>
                      <b className="tabular-nums">{formatUZS(it.amount)}</b>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={TONES[it.status]}>{__UPPER___STATUS_LABELS[it.status]}</Badge>
                        {it.status !== 'cancelled' && (left > 0 ? <Badge tone="warning">осталось {formatUZS(left)}</Badge> : it.amount > 0 ? <Badge tone="success">оплачено</Badge> : null)}
                      </div>
                    </div>
                    {payRight && it.status !== 'cancelled' && left > 0 && (
                      <Button size="sm" onClick={() => setPayFor(it)}>
                        Оплата
                      </Button>
                    )}
                    <Menu items={menu(it)} />
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
      {edit && (
        <ItemSheet
          item={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onDone={() => {
            setEdit(null);
            data.refresh();
          }}
        />
      )}
      {payFor && (
        <PaySheet
          item={payFor}
          onClose={() => setPayFor(null)}
          onDone={() => {
            setPayFor(null);
            data.refresh();
          }}
        />
      )}
    </div>
  );
}

function ItemSheet({ item, onClose, onDone }: { item: __PASCAL__Item | null; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [title, setTitle] = useState(item?.title ?? '');
  const [note, setNote] = useState(item?.note ?? '');
  const [amount, setAmount] = useState<number | null>(item?.amount ?? null);
  const [customer, setCustomer] = useState<CustomerValue>(item?.customerId ? { customerId: item.customerId, customerName: item.customerName ?? '', phone: item.customerPhone ?? '' } : emptyCustomer);
  const form = useFormError([
    ['title', !title.trim() && 'Укажите название'],
    ['amount', amount === null && 'Укажите сумму (0 — бесплатно)'],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = { title: title.trim(), note: note.trim(), amount: amount ?? 0, customerId: customer.customerId, customerName: customer.customerName.trim() || undefined, phone: customer.phone || undefined };
    const r = await run(() => __KEY__Api.save(item?.id, body), { success: item ? 'Запись изменена' : 'Запись добавлена', onError: form.handle });
    if (r) onDone();
  }
  return (
    <Sheet title={item ? 'Запись' : 'Новая запись'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={item ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('title')}>
        <Input type="text" value={title} maxLength={120} autoFocus onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <CustomerPicker value={customer} onChange={setCustomer} error={form.of('customerName')} />
      <Field label="Сумма к оплате *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Заметка">
        <Textarea rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}

function PaySheet({ item, onClose, onDone }: { item: __PASCAL__Item; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const left = item.amount - item.settled;
  const [amount, setAmount] = useState<number | null>(left);
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const total = amount ?? 0;
  const err = total <= 0 ? 'Укажите сумму' : total > left ? `Не больше остатка: ${formatUZS(left)}` : choiceError(choice, total, false);
  const save = () => run(() => __KEY__Api.pay(item.id, { amount: total, payments: buildFixedSettlement(choice, total).payments }), { success: 'Оплата принята' }).then((r) => r && onDone());
  return (
    <Sheet title={`Оплата · ${item.title}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={`Принять ${formatUZS(total)}`} onPrimary={save} loading={pending} disabled={!!err} />}>
      <div className="flex flex-col gap-3">
        <Field label="Сумма" hint={`К оплате осталось ${formatUZS(left)}. Можно принять часть — предоплату`}>
          <MoneyInput value={amount} onChange={setAmount} autoFocus />
        </Field>
        {total > 0 && total <= left && <PaymentPicker total={total} value={choice} onChange={setChoice} canDebt={false} />}
        {err && total > 0 && <div className="text-[13px] text-money-out">{err}</div>}
      </div>
    </Sheet>
  );
}
