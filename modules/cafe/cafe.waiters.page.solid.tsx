import { createMemo, createSignal, For, Show } from 'solid-js';
import { addDays, formatUZS, plural, todayISO } from '@/shared/format';
import { money } from '@/shared/validate';
import { KpiCard } from '@/core/reports/components/KpiCard.solid';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { usePageRefresh } from '@/solid/shared/summary';
import { Busy, Badge, Button, Chips, EmptyState, ErrorState, Field, MoneyInput, Sheet, SheetActions, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '@/solid/shared/ui';
import { rpc } from '@/shared/rpc';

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
const guests = (n: number) => `${n} ${plural(n, 'гость', 'гостя', 'гостей')}`;

/** Выдать чаевые наличными из кассы смены (изъятие — прибыль не меняется) */
function PayoutSheet(props: { row: WaiterRow; onClose: () => void; onDone: () => void }) {
  const row = props.row;
  const { run, pending } = useAction();
  const [amount, setAmount] = createSignal<number | null>(row.tipsOwed);
  const form = useFormError(() => [['amount', money(amount(), 'Укажите сумму') || ((amount() ?? 0) > row.tipsOwed && `К выдаче не больше ${formatUZS(row.tipsOwed)}`)]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.cafe.waiters.payoutTips({ userId: row.userId, amount: amount() ?? 0 }), { success: `${row.name}: выдано ${formatUZS(amount() ?? 0)}`, onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet title={`Чаевые — ${row.name}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={`Выдать ${formatUZS(amount() ?? 0)}`} tone="success" onPrimary={() => void submit()} loading={pending()} />}>
      <div class="text-[15px]">
        К выдаче: <b>{formatUZS(row.tipsOwed)}</b>
      </div>
      <Field label="Сколько выдать" error={form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} />
      </Field>
      <div class="text-[13px] text-muted-foreground">Деньги уйдут из кассы смены как изъятие с пометкой «Чаевые». Выручка и прибыль не меняются: чаевые — не доход заведения.</div>
    </Sheet>
  );
}

/**
 * Официанты: заказы, гости, выручка и средний чек за период; чаевые — заработано и сколько ещё выдать.
 * Официанту — только своя строка. Живые данные (темы cafe и shifts): оплаченный счёт, чаевые и их выдача на другом
 * устройстве меняют цифры сразу.
 */
export default function WaitersPage() {
  const { can } = useAuth();
  const [period, setPeriod] = createSignal<Period>('today');
  const dates = createMemo(() => range(period()), undefined, { equals: (a, b) => a.from === b.from && a.to === b.to });
  const q = createLiveQuery<WaitersView, { from: string; to: string }>({
    source: dates,
    fetch: ({ from, to }) => rpc.cafe.waiters.report({ from, to }),
    topics: ['cafe', 'shifts'],
    key: 'userId',
  });
  usePageRefresh(() => q.refresh());
  const [payout, setPayout] = createSignal<WaiterRow | null>(null);
  const manager = () => can('reports.view');
  const cashier = () => can('shift.close');
  const rows = () => q.data()?.rows ?? [];
  const t = () => q.data()?.totals;

  return (
    <div class="mx-auto flex w-full max-w-[1100px] flex-col gap-3">
      <Toolbar updatedAt={q.updatedAt()} onRefresh={q.refresh}>
        <Chips
          value={period()}
          onChange={setPeriod}
          options={[
            { value: 'today', label: 'Сегодня' },
            { value: 'week', label: '7 дней' },
            { value: 'month', label: 'Месяц' },
          ]}
        />
      </Toolbar>
      <Show when={manager()}>
        <div class="grid grid-cols-2 gap-2.5 min-[700px]:grid-cols-4">
          <KpiCard icon="receipt" label="Заказы" value={t() ? String(t()!.orders) : '…'} footnote={t() ? guests(t()!.guests) : ''} />
          <KpiCard icon="chart" label="Выручка зала" value={t() ? formatUZS(t()!.revenue) : '…'} footnote={t()?.orders ? `средний чек ${formatUZS(Math.round(t()!.revenue / t()!.orders))}` : ''} />
          <KpiCard icon="gift" label="Чаевые" value={t() ? formatUZS(t()!.tips) : '…'} footnote="за период" />
          <KpiCard icon="wallet" tone={t()?.tipsOwed ? 'debt' : undefined} label="Выдать чаевых" value={t() ? formatUZS(t()!.tipsOwed) : '…'} footnote="на сейчас, всем" />
        </div>
      </Show>
      <Show when={q.error()}>
        <ErrorState message={q.error()} onRetry={q.refresh} />
      </Show>
      <Busy on={q.changing()}>
        <Show when={!(q.loading() && !q.data())} fallback={<Skeleton lines={4} />}>
          <Show when={rows().length > 0} fallback={<EmptyState icon="users" title="Заказов за период нет" text="Здесь появятся официанты: сколько заказов и гостей обслужили, выручка и чаевые." />}>
            <div class={cardList}>
              <For each={rows()}>
                {(r) => (
                  <div {...cardItem()} style={{ opacity: r.isActive ? 1 : 0.6, 'flex-wrap': 'wrap' }}>
                    <div class={itemMain}>
                      <div class={itemTitle}>{r.name}</div>
                      <div class={itemSub}>
                        {r.orders} {plural(r.orders, 'заказ', 'заказа', 'заказов')} · {guests(r.guests)}
                        {r.orders ? ` · средний чек ${formatUZS(r.avgCheck)}` : ''}
                        {r.openOrders ? ` · сейчас открыто ${r.openOrders}` : ''}
                      </div>
                      <div class={itemSub}>
                        чаевые за период: <b class="text-foreground">{formatUZS(r.tips)}</b>
                        {r.tipsOwed > 0 ? ` · к выдаче ${formatUZS(r.tipsOwed)}` : ''}
                      </div>
                    </div>
                    <div class={itemSide}>
                      <b class="whitespace-nowrap tabular-nums">{formatUZS(r.revenue)}</b>
                      <Show when={r.tipsOwed > 0}>
                        <Show when={cashier()} fallback={<Badge tone="warning">к выдаче {formatUZS(r.tipsOwed)}</Badge>}>
                          <Button tone="secondary" size="sm" icon="cash" onClick={() => setPayout({ ...r })}>
                            Выдать чаевые
                          </Button>
                        </Show>
                      </Show>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Busy>
      <Show when={payout()}>
        {(p) => (
          <PayoutSheet
            row={p()}
            onClose={() => setPayout(null)}
            onDone={() => {
              setPayout(null);
              void q.refresh();
            }}
          />
        )}
      </Show>
    </div>
  );
}
