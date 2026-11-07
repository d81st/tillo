import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatDate, formatTime, formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { usePageRefresh, useSummary } from '../../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Skeleton, lineStack, useAction, useConfirm, kpi, kpiLabel, kpiValue } from '../../../shared/ui/index';
import type { ApprovalRow, ReviewStatus } from '../../../shared/types';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';

export function ReviewBadge({ status }: { status: ReviewStatus }) {
  if (status === 'approved') return <Badge tone="success" icon="check">утверждено</Badge>;
  if (status === 'disputed') return <Badge tone="danger" icon="alert">не сходится</Badge>;
  return <Badge tone="warning" icon="clock">ждёт утверждения</Badge>;
}

/**
 * Утверждение погашений владельцем («четыре глаза»): кассир принял деньги, владелец сверил кассу и карту.
 * Сгруппировано по дням: сверху итог наличными и картой, чтобы сравнить с фактом.
 */
export default function Approvals({ onHistory }: { onHistory: (customerId: number) => void }) {
  const { can, user } = useAuth();
  const { refresh: refreshSummary } = useSummary();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const data = usePolling(() => api<{ rows: ApprovalRow[] }>('/api/debts/approvals'), 30000);
  usePageRefresh(data.refresh);
  const canApprove = can('debts.approve');
  // «Четыре глаза»: своё погашение утверждает другой человек
  const mine = (r: ApprovalRow) => r.receivedById === user?.id;
  const reload = () => {
    data.refresh();
    refreshSummary();
  };
  const approve = async (ids: number[], what: string) => {
    const r = await run(() => api<{ approved: number }>('/api/debts/approvals/approve', { method: 'POST', body: { paymentIds: ids } }), { success: `Утверждено: ${what}` });
    if (r) reload();
  };

  if (data.error) return <ErrorState message={data.error} onRetry={data.refresh} />;
  if (!data.data) return <Skeleton lines={4} />;
  const rows = data.data.rows;
  if (rows.length === 0) return <EmptyState icon="check" title="Всё утверждено" text="Новые погашения долгов появятся здесь, когда кассир примет оплату." />;

  const days = new Map<string, ApprovalRow[]>();
  for (const r of rows) {
    const key = formatDate(r.at);
    days.set(key, [...(days.get(key) ?? []), r]);
  }

  return (
    <div className="flex flex-col gap-2.5">
      <Alert variant="info">
        <Icon name="shield" size={20} />
        <span>Сверьте наличные в кассе и поступления на карту с итогами дня. Утверждённое погашение окончательно — его нельзя изменить или отменить.</span>
      </Alert>
      {[...days.entries()].map(([day, list]) => {
        const cash = list.filter((r) => r.method === 'cash').reduce((a, r) => a + r.amount, 0);
        const cardSum = list.filter((r) => r.method === 'card').reduce((a, r) => a + r.amount, 0);
        const approvable = list.filter((r) => !mine(r));
        return (
          <Card className="flex flex-col gap-2.5" key={day}>
            <div className="flex items-center justify-between gap-2">
              <b>{day}</b>
              <span className="text-muted-foreground" style={{ fontSize: 13 }}>{list.length} погаш.</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className={kpi('in')}><span className={kpiLabel}><Icon name="cash" size={16} />Наличными</span><span className={kpiValue}>{formatUZS(cash)}</span></div>
              <div className={kpi('card')}><span className={kpiLabel}><Icon name="card" size={16} />Картой</span><span className={kpiValue}>{formatUZS(cardSum)}</span></div>
            </div>
            <div className={lineStack}>
              {list.map((r) => (
                <div className="flex flex-col gap-1 border-b border-border py-2.5 last:border-b-0" key={r.paymentId}>
                  <div className="flex items-center justify-between gap-3">
                    <button type="button" className="min-h-9 min-w-0 text-left font-semibold text-foreground [overflow-wrap:anywhere]" onClick={() => onHistory(r.customerId)}>
                      {r.customerName}
                    </button>
                    <b className="whitespace-nowrap tabular-nums">{formatUZS(r.amount)}</b>
                  </div>
                  <div className="text-[12px] text-muted-foreground">
                    {formatTime(r.at)} · {r.method === 'cash' ? 'наличные' : 'карта'} · принял {r.receivedBy ?? '—'}
                  </div>
                  {r.status === 'disputed' && <div className="text-[12px] text-money-out print:text-black">Не сходится: {r.note}</div>}
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <ReviewBadge status={r.status} />
                    {canApprove && mine(r) && <span className="text-[12px] text-muted-foreground">принимали вы — утверждает другой</span>}
                    {canApprove && !mine(r) && (
                      <span className="ml-auto flex gap-1.5">
                        <Button
                          tone="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={async () => {
                            const c = await confirm({
                              title: 'Не сходится?',
                              message: `${r.customerName}, ${formatUZS(r.amount)}. Погашение останется неутверждённым с вашим комментарием — кассир его увидит.`,
                              confirmText: 'Отметить',
                              danger: true,
                              reason: { label: 'Что не так', required: true, placeholder: 'В кассе на 5000 меньше' },
                            });
                            if (!c.ok) return;
                            const res = await run(() => api(`/api/debts/approvals/${r.paymentId}/dispute`, { method: 'POST', body: { note: c.reason } }), { success: 'Отмечено' });
                            if (res) reload();
                          }}
                        >
                          Не сходится
                        </Button>
                        <Button tone="success" size="sm" disabled={pending} onClick={() => approve([r.paymentId], formatUZS(r.amount))}>
                          Утвердить
                        </Button>
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {canApprove && approvable.length > 1 && (
              <Button
                tone="primary"
                icon="check"
                loading={pending}
                onClick={async () => {
                  const c = await confirm({
                    title: `Утвердить всё за ${day}?`,
                    message: `${approvable.length} погашений на ${formatUZS(approvable.reduce((a, x) => a + x.amount, 0))}. Подтверждаете, что деньги на месте?`,
                    confirmText: 'Утвердить всё',
                  });
                  if (c.ok) await approve(approvable.map((x) => x.paymentId), `${approvable.length} погаш. на ${formatUZS(approvable.reduce((a, x) => a + x.amount, 0))}`);
                }}
              >
                Утвердить всё за день
              </Button>
            )}
          </Card>
        );
      })}
    </div>
  );
}
