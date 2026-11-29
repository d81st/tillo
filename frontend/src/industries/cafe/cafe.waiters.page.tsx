import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { addDays, formatUZS, plural, todayISO } from '../../shared/format';
import { usePolling } from '../../shared/hooks';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, MoneyInput, Sheet, SheetActions, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '../../shared/ui';
import { money } from '../../shared/validate';
import { KpiCard } from '../../core/reports';
import { api } from '../../shared/api';

interface WaiterRow {
  userId: number;
  name: string;
  role: string;
  isActive: boolean;
  orders: number;
  guests: number;
  revenue: number;
  avgCheck: number;
  tips: number;
  tipsOwed: number;
  openOrders: number;
}
interface WaitersView {
  rows: WaiterRow[];
  totals: { orders: number; guests: number; revenue: number; tips: number; tipsOwed: number };
}

type Period = 'today' | 'week' | 'month';
const range = (p: Period) => {
  const today = todayISO();
  if (p === 'today') return { from: today, to: today };
  if (p === 'week') return { from: addDays(today, -6), to: today };
  return { from: `${today.slice(0, 7)}-01`, to: today };
};

/** Выдать чаевые наличными из кассы смены (изъятие — прибыль не меняется) */
function PayoutSheet({ row, onClose, onDone }: { row: WaiterRow; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(row.tipsOwed);
  const form = useFormError([['amount', money(amount, 'Укажите сумму') || ((amount ?? 0) > row.tipsOwed && `К выдаче не больше ${formatUZS(row.tipsOwed)}`)]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => api('/api/cafe/tips/payout', { method: 'POST', body: { userId: row.userId, amount } }), { success: `${row.name}: выдано ${formatUZS(amount ?? 0)}`, onError: form.handle });
    if (r) onDone();
  }
  return (
    <Sheet title={`Чаевые — ${row.name}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={`Выдать ${formatUZS(amount ?? 0)}`} tone="success" onPrimary={submit} loading={pending} />}>
      <div className="text-[15px]">
        К выдаче: <b>{formatUZS(row.tipsOwed)}</b>
      </div>
      <Field label="Сколько выдать" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <div className="text-[13px] text-muted-foreground">Деньги уйдут из кассы смены как изъятие с пометкой «Чаевые». Выручка и прибыль не меняются: чаевые — не доход заведения.</div>
    </Sheet>
  );
}

/**
 * Официанты: заказы, гости, выручка и средний чек за период; чаевые — заработано и сколько ещё выдать.
 * Официанту — только своя строка.
 */
export default function WaitersPage() {
  const { can } = useAuth();
  const [period, setPeriod] = useState<Period>('today');
  const { from, to } = range(period);
  const q = usePolling(() => api<WaitersView>(`/api/cafe/waiters?from=${from}&to=${to}`), 0, [from, to]);
  const [payout, setPayout] = useState<WaiterRow | null>(null);
  const manager = can('reports.view');
  const cashier = can('shift.close');
  const rows = q.data?.rows ?? [];
  const t = q.data?.totals;

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3">
      <Toolbar updatedAt={q.updatedAt} onRefresh={q.refresh}>
        <Chips value={period} onChange={setPeriod} options={[{ value: 'today', label: 'Сегодня' }, { value: 'week', label: '7 дней' }, { value: 'month', label: 'Месяц' }]} />
      </Toolbar>
      {manager && (
        <div className="grid grid-cols-2 gap-2.5 min-[700px]:grid-cols-4">
          <KpiCard icon="receipt" label="Заказы" value={t ? String(t.orders) : '…'} footnote={t ? `${t.guests} ${plural(t.guests, 'гость', 'гостя', 'гостей')}` : ''} />
          <KpiCard icon="chart" label="Выручка зала" value={t ? formatUZS(t.revenue) : '…'} footnote={t && t.orders ? `средний чек ${formatUZS(Math.round(t.revenue / t.orders))}` : ''} />
          <KpiCard icon="gift" label="Чаевые" value={t ? formatUZS(t.tips) : '…'} footnote="за период" />
          <KpiCard icon="wallet" tone={t?.tipsOwed ? 'debt' : undefined} label="Выдать чаевых" value={t ? formatUZS(t.tipsOwed) : '…'} footnote="на сейчас, всем" />
        </div>
      )}
      {q.error && <ErrorState message={q.error} onRetry={q.refresh} />}
      {q.loading && !q.data ? (
        <Skeleton lines={4} />
      ) : rows.length === 0 ? (
        <EmptyState icon="users" title="Заказов за период нет" text="Здесь появятся официанты: сколько заказов и гостей обслужили, выручка и чаевые." />
      ) : (
        <div className={cardList}>
          {rows.map((r) => (
            <div key={r.userId} {...cardItem()} style={{ opacity: r.isActive ? 1 : 0.6, flexWrap: 'wrap' }}>
              <div className={itemMain}>
                <div className={itemTitle}>{r.name}</div>
                <div className={itemSub}>
                  {r.orders} {plural(r.orders, 'заказ', 'заказа', 'заказов')} · {r.guests} {plural(r.guests, 'гость', 'гостя', 'гостей')}
                  {r.orders ? ` · средний чек ${formatUZS(r.avgCheck)}` : ''}
                  {r.openOrders ? ` · сейчас открыто ${r.openOrders}` : ''}
                </div>
                <div className={itemSub}>
                  чаевые за период: <b className="text-foreground">{formatUZS(r.tips)}</b>
                  {r.tipsOwed > 0 ? ` · к выдаче ${formatUZS(r.tipsOwed)}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <b className="whitespace-nowrap tabular-nums">{formatUZS(r.revenue)}</b>
                {r.tipsOwed > 0 ? (
                  cashier ? (
                    <Button tone="secondary" size="sm" icon="cash" onClick={() => setPayout(r)}>
                      Выдать чаевые
                    </Button>
                  ) : (
                    <Badge tone="warning">к выдаче {formatUZS(r.tipsOwed)}</Badge>
                  )
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
      {payout && (
        <PayoutSheet
          row={payout}
          onClose={() => setPayout(null)}
          onDone={() => {
            setPayout(null);
            q.refresh();
          }}
        />
      )}
    </div>
  );
}
