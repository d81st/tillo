import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { formatDate, formatTime, formatUZS } from '../shared/format';
import { usePolling } from '../shared/hooks';
import { Icon } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Skeleton, useAction, useConfirm } from '../shared/ui';
import type { ApprovalRow, ReviewStatus } from '../shared/types';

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
  const { can } = useAuth();
  const { refresh: refreshSummary } = useSummary();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const data = usePolling(() => api<{ rows: ApprovalRow[] }>('/api/debts/approvals'), 30000);
  usePageRefresh(data.refresh);
  const canApprove = can('debts.approve');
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
    <div className="stack">
      <div className="notice notice-info">
        <Icon name="shield" size={20} />
        <span>Сверьте наличные в кассе и поступления на карту с итогами дня. Утверждённое погашение окончательно — его нельзя изменить или отменить.</span>
      </div>
      {[...days.entries()].map(([day, list]) => {
        const cash = list.filter((r) => r.method === 'cash').reduce((a, r) => a + r.amount, 0);
        const card = list.filter((r) => r.method === 'card').reduce((a, r) => a + r.amount, 0);
        return (
          <div className="card stack" key={day}>
            <div className="row-between">
              <b>{day}</b>
              <span className="muted" style={{ fontSize: 13 }}>{list.length} погаш.</span>
            </div>
            <div className="grid-2">
              <div className="kpi kpi-in"><span className="kpi-label"><Icon name="cash" size={16} />Наличными</span><span className="kpi-value">{formatUZS(cash)}</span></div>
              <div className="kpi kpi-card"><span className="kpi-label"><Icon name="card" size={16} />Картой</span><span className="kpi-value">{formatUZS(card)}</span></div>
            </div>
            <div className="lines">
              {list.map((r) => (
                <div className="line" key={r.paymentId} style={{ alignItems: 'flex-start' }}>
                  <button type="button" className="line-label" style={{ textAlign: 'left' }} onClick={() => onHistory(r.customerId)}>
                    <span>
                      {r.customerName}
                      <small style={{ display: 'block' }}>
                        {formatTime(r.at)} · {r.method === 'cash' ? 'наличные' : 'карта'} · принял {r.receivedBy ?? '—'}
                      </small>
                      {r.status === 'disputed' && (
                        <small style={{ display: 'block' }} className="money-out">
                          Не сходится: {r.note}
                        </small>
                      )}
                    </span>
                  </button>
                  <span className="line-value" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                    <b className="num">{formatUZS(r.amount)}</b>
                    <ReviewBadge status={r.status} />
                    {canApprove && (
                      <span className="row" style={{ gap: 6 }}>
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
                  </span>
                </div>
              ))}
            </div>
            {canApprove && list.length > 1 && (
              <Button
                tone="primary"
                icon="check"
                loading={pending}
                onClick={async () => {
                  const c = await confirm({
                    title: `Утвердить всё за ${day}?`,
                    message: `${list.length} погашений: наличными ${formatUZS(cash)}, картой ${formatUZS(card)}. Подтверждаете, что деньги на месте?`,
                    confirmText: 'Утвердить всё',
                  });
                  if (c.ok) await approve(list.map((x) => x.paymentId), `${list.length} погаш. на ${formatUZS(cash + card)}`);
                }}
              >
                Утвердить всё за день
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
