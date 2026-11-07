import { useEffect, useRef } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { useNow, usePolling } from '../../shared/hooks';
import { Icon } from '../../shared/icons';
import { beep, usePageRefresh } from '../../shared/summary';
import { Button, EmptyState, ErrorState, Skeleton, Toolbar, useAction } from '../../shared/ui/index';
import type { KitchenItem } from '../../shared/types';
import { cn } from '@/lib/utils';

const mins = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));

/**
 * Экран кухни (телефон или планшет на кухне): заказы по порядку отправки, у каждого блюда — «Готовлю» → «Готово».
 * Новые блюда — со звуком. Блюдо ждёт дольше 15 минут — карточка краснеет.
 */
export default function KitchenPage() {
  const { can } = useAuth();
  const now = useNow(15000);
  const { run, pending } = useAction();
  const q = usePolling(() => api<KitchenItem[]>('/api/cafe/kitchen'), 4000);
  usePageRefresh(q.refresh);
  const cook = can('kitchen.view');
  const items = q.data ?? [];

  // Звук, когда пришли новые блюда (не на первой загрузке)
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    if (!q.data) return;
    const ids = new Set(q.data.filter((i) => i.status === 'sent').map((i) => i.id));
    if (seen.current && [...ids].some((id) => !seen.current!.has(id))) {
      beep();
      navigator.vibrate?.([120, 80, 120]);
    }
    seen.current = new Set([...(seen.current ?? []), ...ids]);
  }, [q.data]);

  // Группы по заказам — в порядке, как пришли на кухню
  const groups: Array<{ orderId: number; title: string; waiter: string | null; sentAt: string; items: KitchenItem[] }> = [];
  for (const i of items) {
    let g = groups.find((x) => x.orderId === i.orderId);
    if (!g) {
      g = { orderId: i.orderId, title: i.tableName ?? (i.label || 'С собой'), waiter: i.waiterName, sentAt: i.sentAt, items: [] };
      groups.push(g);
    }
    g.items.push(i);
  }
  const todo = items.filter((i) => i.status !== 'ready').length;

  const set = async (i: KitchenItem, status: 'cooking' | 'ready') => {
    const r = await run(() => api(`/api/cafe/items/${i.id}/status`, { method: 'POST', body: { status } }));
    if (r) q.refresh();
  };

  return (
    <div className="flex flex-col gap-3">
      <Toolbar updatedAt={q.updatedAt} onRefresh={q.refresh} />
      <div className="text-[14px] text-muted-foreground">
        {todo > 0 ? <>Готовить: <b className="text-foreground">{todo}</b></> : 'Всё приготовлено'}
        {items.length - todo > 0 && <> · ждут официанта: <b className="text-money-in">{items.length - todo}</b></>}
      </div>
      {q.error && <ErrorState message={q.error} onRetry={q.refresh} />}
      {q.loading && !q.data ? (
        <Skeleton lines={5} />
      ) : groups.length === 0 ? (
        <EmptyState icon="check" title="Заказов нет" text="Новые блюда появятся здесь со звуком, как только официант отправит заказ." />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
          {groups.map((g) => {
            const wait = mins(g.sentAt, now);
            const late = wait >= 15 && g.items.some((i) => i.status !== 'ready');
            return (
              <section key={g.orderId} className={cn('flex flex-col gap-2 rounded-lg border bg-card p-3', late ? 'border-money-out' : 'border-border')}>
                <div className="flex items-center justify-between gap-2">
                  <b className="truncate font-heading text-[18px]">{g.title}</b>
                  <span className={cn('shrink-0 font-mono text-[14px] font-bold tabular-nums', late ? 'text-money-out' : 'text-muted-foreground')}>
                    <Icon name="clock" size={16} className="mr-1 inline" />
                    {wait} мин
                  </span>
                </div>
                {g.waiter && <div className="-mt-1.5 text-[12.5px] text-muted-foreground">официант: {g.waiter}</div>}
                {g.items.map((i) => (
                  <div key={i.id} className={cn('flex min-h-[56px] items-center gap-2 rounded-md border px-2.5 py-1.5', i.status === 'ready' ? 'border-money-in bg-[var(--in-soft)]' : i.status === 'cooking' ? 'border-primary' : 'border-border')}>
                    <div className="min-w-0 flex-1">
                      <div className="text-[16px] font-bold">
                        {i.qty > 1 && <span className="mr-1 text-primary">{i.qty}×</span>}
                        {i.name}
                      </div>
                      {i.options.length > 0 && <div className="text-[14px] font-semibold text-primary">{i.options.join(', ')}</div>}
                      {i.note && <div className="text-[13px] font-semibold text-money-debt">{i.note}</div>}
                    </div>
                    {cook && i.status === 'sent' && (
                      <Button tone="secondary" size="sm" onClick={() => set(i, 'cooking')} disabled={pending}>
                        Готовлю
                      </Button>
                    )}
                    {cook && (i.status === 'sent' || i.status === 'cooking') && (
                      <Button tone="success" size="sm" icon="check" onClick={() => set(i, 'ready')} disabled={pending}>
                        Готово
                      </Button>
                    )}
                    {i.status === 'ready' && <span className="shrink-0 text-[13px] font-semibold text-money-in">ждёт официанта</span>}
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
