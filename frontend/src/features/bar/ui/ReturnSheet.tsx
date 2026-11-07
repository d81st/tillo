import { useEffect, useState } from 'react';
import { api } from '../../../shared/api';
import { formatDateTime, formatUZS, itemQtyLabel, kgText, methodLabel, parseKg } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Icon } from '../../../shared/icons';
import { Badge, EmptyState, ErrorState, Field, NumberStepper, SearchBox, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction } from '../../../shared/ui/index';
import type { ReturnInfo, ReturnableSale } from '../../../shared/types';
import { cn } from '@/lib/utils';

const REASONS = ['Передумал', 'Брак', 'Не подошёл', 'Просрочен'];

type Pick = { qty: string; restock: boolean };

/**
 * Возврат товара покупателем: найти чек (номер или товар), отметить, что и сколько вернули,
 * на полку или в брак, и как отдать деньги. Деньги — из кассы текущей смены.
 */
export default function ReturnSheet({ saleId: initialId, readOnly, onClose, onDone }: { saleId?: number; readOnly?: boolean; onClose: () => void; onDone: () => void }) {
  const [saleId, setSaleId] = useState<number | null>(initialId ?? null);
  return saleId === null ? (
    <FindSale onClose={onClose} onPick={setSaleId} />
  ) : (
    <ReturnForm saleId={saleId} readOnly={readOnly} onBack={initialId ? undefined : () => setSaleId(null)} onClose={onClose} onDone={onDone} />
  );
}

function FindSale({ onClose, onPick }: { onClose: () => void; onPick: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const list = usePolling(() => api<ReturnableSale[]>(`/api/sales/returnable?q=${encodeURIComponent(debounced)}`), 0, [debounced]);
  return (
    <Sheet title="Возврат товара" onClose={onClose}>
      <div className="text-[14px] text-muted-foreground">Найдите чек: номер с чека (например 125) или название товара. Показаны оплаченные чеки за 30 дней.</div>
      <SearchBox autoFocus value={q} placeholder="Номер чека или товар" onChange={(e) => setQ(e.target.value)} />
      {list.error && <ErrorState message={list.error} onRetry={list.refresh} />}
      {list.loading && !list.data ? (
        <Skeleton lines={4} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState icon="receipt" title="Чеков не найдено" text="Проверьте номер или поищите по названию товара." />
      ) : (
        <div className={cardList}>
          {(list.data ?? []).map((s) => (
            <button key={s.id} type="button" {...cardItem({ button: true })} onClick={() => onPick(s.id)}>
              <div className={itemMain}>
                <div className={itemTitle}>
                  Чек #{s.id} · {s.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}
                </div>
                <div className={itemSub}>
                  {formatDateTime(s.createdAt)} · {s.createdBy}
                </div>
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(s.total)}</b>
                {s.returned > 0 ? <Badge tone="warning">возврат {formatUZS(s.returned)}</Badge> : s.paymentMethod ? <Badge>{methodLabel(s.paymentMethod)}</Badge> : null}
              </div>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}

function ReturnForm({ saleId, readOnly, onBack, onClose, onDone }: { saleId: number; readOnly?: boolean; onBack?: () => void; onClose: () => void; onDone: () => void }) {
  const info = usePolling(() => api<ReturnInfo>(`/api/sales/${saleId}/return-info`), 0, [saleId]);
  const { run, pending } = useAction();
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [method, setMethod] = useState<'cash' | 'card' | null>(null);
  const [reason, setReason] = useState('');
  const d = info.data;
  const m = method ?? (d?.paymentMethod === 'card' ? 'card' : 'cash');

  // Сколько выбрали: штуки или граммы (на вес — килограммы в поле)
  const qtyOf = (it: ReturnInfo['items'][number]) => {
    const v = picks[it.id]?.qty ?? '';
    return it.qtyUnit === 1000 ? parseKg(v) ?? 0 : Number(v) || 0;
  };
  const amountOf = (it: ReturnInfo['items'][number]) => {
    const q = qtyOf(it);
    const left = it.qty - it.returnedQty;
    if (q <= 0) return 0;
    return q === left ? it.amount - it.refunded : Math.round((it.amount * q) / it.qty);
  };
  const chosen = (d?.items ?? []).filter((it) => qtyOf(it) > 0);
  const over = chosen.find((it) => qtyOf(it) > it.qty - it.returnedQty);
  const total = chosen.reduce((s, it) => s + amountOf(it), 0);
  const set = (id: number, p: Partial<Pick>) => setPicks((x) => ({ ...x, [id]: { qty: x[id]?.qty ?? '', restock: x[id]?.restock ?? true, ...p } }));
  const ready = !!d && !d.blocker && chosen.length > 0 && !over && reason.trim().length >= 2;

  async function submit() {
    if (!d || !ready) return;
    const r = await run(
      () =>
        api(`/api/sales/${saleId}/returns`, {
          method: 'POST',
          body: { items: chosen.map((it) => ({ saleItemId: it.id, qty: qtyOf(it), restock: picks[it.id]?.restock ?? true })), method: m, reason: reason.trim() },
        }),
      { success: `Возврат ${formatUZS(total)} — ${m === 'cash' ? 'отдайте наличные из кассы' : 'верните на карту покупателя'}` },
    );
    if (r) onDone();
  }

  return (
    <Sheet
      title={`Возврат · чек #${saleId}`}
      onClose={onClose}
      locked={pending}
      footer={
        readOnly ? (
          <SheetActions onCancel={onBack ?? onClose} cancelText={onBack ? 'Другой чек' : 'Закрыть'} />
        ) : (
        <SheetActions
          onCancel={onBack ?? onClose}
          cancelText={onBack ? 'Другой чек' : 'Отмена'}
          primaryText={total > 0 ? `Вернуть ${formatUZS(total)}` : 'Вернуть'}
          tone="danger"
          onPrimary={submit}
          loading={pending}
          disabled={!ready}
        />
        )
      }
    >
      {info.error && <ErrorState message={info.error} onRetry={info.refresh} />}
      {!d ? (
        <Skeleton lines={5} />
      ) : (
        <>
          <div className="text-[14px] text-muted-foreground">
            {formatDateTime(d.createdAt)} · чек на {formatUZS(d.total)}
            {d.paymentMethod ? ` · ${methodLabel(d.paymentMethod)}` : ''}
          </div>
          {readOnly && <div className="text-[14px] text-muted-foreground">Только просмотр: возврат оформляют администратор или кассир с правом «Возврат товара».</div>}
          {d.blocker && !readOnly && (
            <Alert variant="warning">
              <Icon name="alert" size={20} />
              <span>{d.blocker}</span>
            </Alert>
          )}
          <div className="flex flex-col gap-2">
            {d.items.map((it) => {
              const left = it.qty - it.returnedQty;
              const w = it.qtyUnit === 1000;
              const p = picks[it.id];
              const q = qtyOf(it);
              return (
                <div key={it.id} className={cn('flex flex-col gap-2 rounded-md border p-2.5', q > 0 ? 'border-primary' : 'border-border', left <= 0 && 'opacity-60')}>
                  <div className="flex items-baseline justify-between gap-2">
                    <b className="min-w-0 flex-1 truncate">{it.name}</b>
                    <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
                      куплено {w ? `${kgText(it.qty)} кг` : `${it.qty} шт`} · {formatUZS(it.amount)}
                    </span>
                  </div>
                  {readOnly ? (
                    <div className="text-[13px] text-muted-foreground">
                      {it.returnedQty > 0 ? `вернули ${w ? `${kgText(it.returnedQty)} кг` : `${it.returnedQty} шт`} · ${formatUZS(it.refunded)}` : 'не возвращали'}
                    </div>
                  ) : left <= 0 ? (
                    <div className="text-[13px] text-muted-foreground">уже возвращено полностью</div>
                  ) : (
                    <>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                        {w ? (
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={p?.qty ?? ''}
                            placeholder={`вернуть, кг (до ${kgText(left)})`}
                            onChange={(e) => set(it.id, { qty: e.target.value.replace(/[^\d.,]/g, '') })}
                            aria-label={`${it.name}: вернуть, кг`}
                          />
                        ) : (
                          <NumberStepper value={p?.qty ?? ''} onChange={(qty) => set(it.id, { qty })} min={0} max={left} suffix="шт" label={`${it.name}: вернуть`} />
                        )}
                        <b className="min-w-[88px] text-right tabular-nums">{q > 0 ? formatUZS(amountOf(it)) : ''}</b>
                      </div>
                      {it.returnedQty > 0 && <div className="text-[12.5px] text-muted-foreground">уже вернули {w ? `${kgText(it.returnedQty)} кг` : `${it.returnedQty} шт`}</div>}
                      {q > left && <div className="text-[13px] text-money-out">Больше, чем можно вернуть: {w ? `${kgText(left)} кг` : `${left} шт`}</div>}
                      {q > 0 && (
                        <Switch
                          checked={p?.restock ?? true}
                          onChange={(restock) => set(it.id, { restock })}
                          label="Вернуть на полку"
                          description={(p?.restock ?? true) ? 'Товар снова в продаже' : 'Брак — товар списывается'}
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {!d.blocker && !readOnly && (
            <>
              <Field label="Как отдать деньги">
                <Segmented block value={m} onChange={setMethod} options={[{ value: 'cash', label: 'Наличными из кассы' }, { value: 'card', label: 'На карту' }]} />
              </Field>
              <Field label="Причина *">
                <Input type="text" value={reason} maxLength={200} placeholder="Почему вернули" onChange={(e) => setReason(e.target.value)} />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {REASONS.map((r) => (
                    <button key={r} type="button" onClick={() => setReason(r)} className={cn('min-h-9 rounded-full border border-border px-3 text-[13px]', reason === r && 'border-primary text-primary')}>
                      {r}
                    </button>
                  ))}
                </div>
              </Field>
            </>
          )}
          {d.returns.length > 0 && (
            <div className="text-[13px] text-muted-foreground">
              <b className="text-foreground">Уже возвращали:</b>
              {d.returns.map((r) => (
                <div key={r.id}>
                  {formatDateTime(r.createdAt)} · {formatUZS(r.total)} {r.method === 'cash' ? 'наличными' : 'на карту'} · {r.reason}
                  {r.by ? ` · ${r.by}` : ''}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
