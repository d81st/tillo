import { useState } from 'react';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatDateTime, formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Input } from '@/components/ui/input';
import { Badge, Button, EmptyState, ErrorState, Field, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../shared/ui/index';
import { cn } from '@/lib/utils';

interface Supplier {
  id: number;
  name: string;
  phone: string;
  note: string;
  isActive: boolean;
  receipts: number;
  lastReceiptAt: string | null;
  bought?: number;
  paid?: number;
  debt?: number;
}

interface SupplierCard extends Supplier {
  receiptsList: Array<{ id: number; total: number; itemsCount: number; createdAt: string; comment: string; by: string | null; paidAtReceipt: number }>;
  payments: Array<{ id: number; amount: number; method: 'cash' | 'card'; note: string; createdAt: string; receiptId: number | null; cancelled: boolean; by: string | null }>;
}

/** Поставщики: сколько кому должны, приходы и оплаты; оплата долга частями */
export default function SuppliersSheet({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const list = usePolling(() => api<{ suppliers: Supplier[]; totalDebt: number | null }>('/api/suppliers'), 0);
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const manager = can('bar.manage');
  const rows = list.data?.suppliers ?? [];
  return (
    <>
      <Sheet title="Поставщики" onClose={onClose} wide>
        {list.data?.totalDebt !== null && list.data?.totalDebt !== undefined && (
          <div className={cn('flex items-baseline justify-between rounded-md px-3 py-2.5', list.data.totalDebt > 0 ? 'bg-[var(--debt-soft)]' : 'bg-surface-2')}>
            <span className="text-[14px] font-semibold">Должны поставщикам</span>
            <b className={cn('font-mono text-[20px] tabular-nums', list.data.totalDebt > 0 && 'text-money-debt')}>{formatUZS(list.data.totalDebt)}</b>
          </div>
        )}
        {manager && (
          <Button tone="secondary" size="sm" icon="plus" className="self-start" onClick={() => setEditing('new')}>
            Поставщик
          </Button>
        )}
        {list.error && <ErrorState message={list.error} onRetry={list.refresh} />}
        {list.loading && !list.data ? (
          <Skeleton lines={4} />
        ) : rows.length === 0 ? (
          <EmptyState icon="box" title="Поставщиков пока нет" text="Поставщик добавится сам, когда вы впишете его в приход товара. Или добавьте заранее." />
        ) : (
          <div className={cardList}>
            {rows.map((s) => (
              <button key={s.id} type="button" {...cardItem({ button: true })} onClick={() => setOpen(s.id)} disabled={s.debt === undefined}>
                <div className={itemMain}>
                  <div className={itemTitle}>
                    {s.name} {!s.isActive && <Badge>скрыт</Badge>}
                  </div>
                  <div className={itemSub}>
                    {s.receipts} {s.receipts === 1 ? 'приход' : 'приходов'}
                    {s.lastReceiptAt ? ` · последний ${formatDateTime(s.lastReceiptAt)}` : ''}
                    {s.phone ? ` · ${s.phone}` : ''}
                  </div>
                </div>
                {s.debt !== undefined && (
                  <div className={itemSide}>
                    {s.debt > 0 ? <b className="text-money-debt tabular-nums">{formatUZS(s.debt)}</b> : <span className="text-[13px] text-money-in">долга нет</span>}
                    {s.bought ? <span className="text-[12px] text-muted-foreground">куплено {formatUZS(s.bought)}</span> : null}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </Sheet>
      {open !== null && (
        <SupplierCardSheet
          id={open}
          onClose={() => {
            setOpen(null);
            list.refresh();
          }}
          onEdit={(s) => setEditing(s)}
        />
      )}
      {editing && (
        <SupplierEditSheet
          supplier={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            list.refresh();
          }}
        />
      )}
    </>
  );
}

function SupplierCardSheet({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit: (s: Supplier) => void }) {
  const { can, hasModule } = useAuth();
  const card = usePolling(() => api<SupplierCard>(`/api/suppliers/${id}`), 0, [id]);
  const [paying, setPaying] = useState(false);
  const s = card.data;
  const canPay = can('expenses.manage') && hasModule('expenses');
  return (
    <>
      <Sheet
        title={s?.name ?? 'Поставщик'}
        onClose={onClose}
        wide
        footer={
          s && (
            <SheetActions
              onCancel={onClose}
              cancelText="Закрыть"
              primaryText={canPay && (s.debt ?? 0) > 0 ? 'Оплатить долг' : undefined}
              onPrimary={canPay && (s.debt ?? 0) > 0 ? () => setPaying(true) : undefined}
            />
          )
        }
      >
        {card.error && <ErrorState message={card.error} onRetry={card.refresh} />}
        {!s ? (
          <Skeleton lines={5} />
        ) : (
          <>
            <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">
              {[
                ['Куплено', s.bought ?? 0, ''],
                ['Оплачено', s.paid ?? 0, ''],
                ['Долг', s.debt ?? 0, (s.debt ?? 0) > 0 ? 'text-money-debt' : 'text-money-in'],
              ].map(([label, v, tone]) => (
                <div key={label as string} className="rounded-md bg-surface-2 px-3 py-2">
                  <div className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{label}</div>
                  <b className={cn('font-mono text-[16px] whitespace-nowrap tabular-nums max-[420px]:text-[13px]', tone as string)}>{formatUZS(v as number)}</b>
                </div>
              ))}
            </div>
            {(s.phone || s.note) && (
              <div className="text-[14px] text-muted-foreground">
                {s.phone && (
                  <a href={`tel:${s.phone}`} className="text-primary">
                    {s.phone}
                  </a>
                )}
                {s.phone && s.note ? ' · ' : ''}
                {s.note}
              </div>
            )}
            {can('bar.manage') && (
              <Button tone="ghost" size="sm" icon="edit" className="self-start" onClick={() => onEdit(s)}>
                Изменить
              </Button>
            )}
            <div>
              <b>Приходы</b>
              {s.receiptsList.length === 0 ? (
                <div className="mt-1 text-[14px] text-muted-foreground">Приходов от этого поставщика ещё не было.</div>
              ) : (
                <div className={cn(lineStack, 'mt-2')}>
                  {s.receiptsList.map((r) => (
                    <div {...lineRow()} key={r.id}>
                      <span className={lineLabel}>
                        <span>
                          Приход #{r.id} · {r.itemsCount} поз.
                          <small style={{ display: 'block' }}>
                            {formatDateTime(r.createdAt)}
                            {r.by ? ` · ${r.by}` : ''}
                            {r.paidAtReceipt > 0 ? ` · оплачено сразу ${formatUZS(r.paidAtReceipt)}` : ' · в долг'}
                          </small>
                        </span>
                      </span>
                      <span className={lineValue}>{formatUZS(r.total)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {s.payments.length > 0 && (
              <div>
                <b>Оплаты</b>
                <div className={cn(lineStack, 'mt-2')}>
                  {s.payments.map((p) => (
                    <div {...lineRow()} key={p.id}>
                      <span className={lineLabel}>
                        <span className={p.cancelled ? 'line-through opacity-60' : undefined}>
                          {p.method === 'cash' ? 'Из кассы' : 'Картой'}
                          {p.receiptId ? ` · при приходе #${p.receiptId}` : ''}
                          {p.note && !p.receiptId ? ` · ${p.note}` : ''}
                          <small style={{ display: 'block' }}>
                            {formatDateTime(p.createdAt)}
                            {p.by ? ` · ${p.by}` : ''}
                            {p.cancelled ? ' · расход удалён — не считается' : ''}
                          </small>
                        </span>
                      </span>
                      <span className={cn(lineValue, !p.cancelled && 'text-money-in')}>{formatUZS(p.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </Sheet>
      {paying && s && (
        <PaySheet
          supplier={s}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            card.refresh();
          }}
        />
      )}
    </>
  );
}

function PaySheet({ supplier, onClose, onDone }: { supplier: SupplierCard; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const debt = supplier.debt ?? 0;
  const [amount, setAmount] = useState<number | null>(debt);
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const [note, setNote] = useState('');
  const form = useFormError([['amount', !amount ? 'Укажите сумму' : amount > debt ? `Больше долга: ${formatUZS(debt)}` : false]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => api(`/api/suppliers/${supplier.id}/payments`, { method: 'POST', body: { amount, method, note: note.trim() } }), {
      success: `Оплачено ${formatUZS(amount ?? 0)} — «${supplier.name}»`,
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet title={`Оплата — ${supplier.name}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={`Оплатить${amount ? ` · ${formatUZS(amount)}` : ''}`} onPrimary={submit} loading={pending} />}>
      <div className="text-[14px] text-muted-foreground">
        Долг: <b className="text-money-debt">{formatUZS(debt)}</b>. Можно оплатить частью — остаток останется долгом.
      </div>
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} autoFocus />
      </Field>
      <Field label="Откуда" hint={method === 'cash' ? 'Из кассы открытой смены — расход «Закупка».' : 'Картой или переводом — расход «Закупка».'}>
        <Segmented block value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Из кассы' }, { value: 'card', label: 'Картой / переводом' }]} />
      </Field>
      <Field label="Комментарий">
        <Input type="text" value={note} maxLength={200} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}

function SupplierEditSheet({ supplier, onClose, onDone }: { supplier: Supplier | null; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [note, setNote] = useState(supplier?.note ?? '');
  const [isActive, setActive] = useState(supplier?.isActive ?? true);
  const form = useFormError([['name', !name.trim() && 'Укажите название поставщика']]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () => api(supplier ? `/api/suppliers/${supplier.id}` : '/api/suppliers', { method: supplier ? 'PUT' : 'POST', body: { name: name.trim(), phone: phone.trim(), note: note.trim(), isActive } }),
      { success: supplier ? 'Поставщик сохранён' : 'Поставщик добавлен', onError: form.handle },
    );
    if (r) onDone();
  }
  return (
    <Sheet title={supplier ? 'Поставщик' : 'Новый поставщик'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={supplier ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={80} placeholder="ООО «Оптовик», Рустам с рынка" onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field label="Телефон" error={form.of('phone')}>
        <Input type="tel" inputMode="tel" value={phone} maxLength={20} placeholder="+998 XX XXX XX XX" onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <Field label="Заметка" error={form.of('note')}>
        <Input type="text" value={note} maxLength={200} placeholder="Что возит, когда приезжает" onChange={(e) => setNote(e.target.value)} />
      </Field>
      {supplier && <Switch checked={isActive} onChange={setActive} label="Показывать в списке прихода" description="Скрытый поставщик остаётся в истории и долгах" />}
    </Sheet>
  );
}
