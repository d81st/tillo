/** @jsxImportSource solid-js */
import { createMemo, For, Show } from 'solid-js';
import { formatDate, formatTime, formatUZS } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { usePageRefresh, useSummaryRefresh } from '../../../solid/shared/summary';
import { Alert, Card } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, ErrorState, Skeleton, kpi, kpiLabel, kpiValue, lineStack, useAction, useConfirm } from '../../../solid/shared/ui';
import type { ApprovalRow, ReviewStatus } from '../debts.types';
import * as debtsApi from '../debts.api';

export function ReviewBadge(props: { status: ReviewStatus }) {
  return (
    <Show
      when={props.status === 'approved'}
      fallback={
        <Show
          when={props.status === 'disputed'}
          fallback={
            <Badge tone="warning" icon="clock">
              ждёт утверждения
            </Badge>
          }
        >
          <Badge tone="danger" icon="alert">
            не сходится
          </Badge>
        </Show>
      }
    >
      <Badge tone="success" icon="check">
        утверждено
      </Badge>
    </Show>
  );
}

/**
 * Утверждение погашений владельцем («четыре глаза», как Approvals.tsx): кассир принял деньги, владелец сверил кассу и карту.
 * Сгруппировано по дням. Живые данные (тема debts): погашение, принятое на кассе, появляется здесь сразу.
 */
export default function Approvals(props: { onHistory: (customerId: number) => void }) {
  const { can, user } = useAuth();
  const refreshSummary = useSummaryRefresh();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const data = createLiveQuery({ fetch: () => debtsApi.listApprovals<{ rows: ApprovalRow[] }>(), topics: ['debts'], pollMs: 30000, key: 'paymentId' });
  usePageRefresh(() => data.refresh());
  const canApprove = () => can('debts.approve');
  // «Четыре глаза»: своё погашение утверждает другой человек
  const mine = (r: ApprovalRow) => r.receivedById === user()?.id;
  const reload = () => {
    void data.refresh();
    void refreshSummary();
  };
  const approve = async (ids: number[], what: string) => {
    const r = await run(() => debtsApi.approvePayments<{ approved: number }>({ paymentIds: ids }), { success: `Утверждено: ${what}` });
    if (r) reload();
  };
  // По дням: список — сами дни (строки), погашения дня — те же объекты хранилища; живое обновление не пересоздаёт
  // карточку дня и кнопки в ней (фокус остаётся на месте)
  const byDay = createMemo(() => {
    const map = new Map<string, ApprovalRow[]>();
    for (const r of data.data()?.rows ?? []) {
      const key = formatDate(r.at);
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    return map;
  });
  const days = createMemo(() => [...byDay().keys()], [], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });

  return (
    <Show when={!data.error()} fallback={<ErrorState message={data.error()} onRetry={data.refresh} />}>
      <Show when={data.data()} fallback={<Skeleton lines={4} />}>
        <Show when={(data.data()?.rows ?? []).length > 0} fallback={<EmptyState icon="check" title="Всё утверждено" text="Новые погашения долгов появятся здесь, когда кассир примет оплату." />}>
          <div class="flex flex-col gap-2.5">
            <Alert variant="info">
              <Icon name="shield" size={20} />
              <span>Сверьте наличные в кассе и поступления на карту с итогами дня. Утверждённое погашение окончательно — его нельзя изменить или отменить.</span>
            </Alert>
            <For each={days()}>
              {(day) => {
                const list = () => byDay().get(day) ?? [];
                const cash = () => list().filter((r) => r.method === 'cash').reduce((a, r) => a + r.amount, 0);
                const cardSum = () => list().filter((r) => r.method === 'card').reduce((a, r) => a + r.amount, 0);
                const approvable = () => list().filter((r) => !mine(r));
                return (
                  <Card class="flex flex-col gap-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <b>{day}</b>
                      <span class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                        {list().length} погаш.
                      </span>
                    </div>
                    <div class="grid grid-cols-2 gap-2.5">
                      <div class={kpi('in')}>
                        <span class={kpiLabel}>
                          <Icon name="cash" size={16} />
                          Наличными
                        </span>
                        <span class={kpiValue}>{formatUZS(cash())}</span>
                      </div>
                      <div class={kpi('card')}>
                        <span class={kpiLabel}>
                          <Icon name="card" size={16} />
                          Картой
                        </span>
                        <span class={kpiValue}>{formatUZS(cardSum())}</span>
                      </div>
                    </div>
                    <div class={lineStack}>
                      <For each={list()}>
                        {(r) => (
                          <div class="flex flex-col gap-1 border-b border-border py-2.5 last:border-b-0">
                            <div class="flex items-center justify-between gap-3">
                              <button type="button" class="min-h-9 min-w-0 text-left font-semibold text-foreground [overflow-wrap:anywhere]" onClick={() => props.onHistory(r.customerId)}>
                                {r.customerName}
                              </button>
                              <b class="whitespace-nowrap tabular-nums">{formatUZS(r.amount)}</b>
                            </div>
                            <div class="text-[12px] text-muted-foreground">
                              {formatTime(r.at)} · {r.method === 'cash' ? 'наличные' : 'карта'} · принял {r.receivedBy ?? '—'}
                            </div>
                            <Show when={r.status === 'disputed'}>
                              <div class="text-[12px] text-money-out print:text-black">Не сходится: {r.note}</div>
                            </Show>
                            <div class="mt-1 flex flex-wrap items-center justify-between gap-2">
                              <ReviewBadge status={r.status} />
                              <Show when={canApprove() && mine(r)}>
                                <span class="text-[12px] text-muted-foreground">принимали вы — утверждает другой</span>
                              </Show>
                              <Show when={canApprove() && !mine(r)}>
                                <span class="ml-auto flex gap-1.5">
                                  <Button
                                    tone="ghost"
                                    size="sm"
                                    disabled={pending()}
                                    onClick={async () => {
                                      const c = await confirm({
                                        title: 'Не сходится?',
                                        message: `${r.customerName}, ${formatUZS(r.amount)}. Погашение останется неутверждённым с вашим комментарием — кассир его увидит.`,
                                        confirmText: 'Отметить',
                                        danger: true,
                                        reason: { label: 'Что не так', required: true, placeholder: 'В кассе на 5000 меньше' },
                                      });
                                      if (!c.ok) return;
                                      const res = await run(() => debtsApi.disputePayment(r.paymentId, { note: c.reason }), { success: 'Отмечено' });
                                      if (res) reload();
                                    }}
                                  >
                                    Не сходится
                                  </Button>
                                  <Button tone="success" size="sm" disabled={pending()} onClick={() => void approve([r.paymentId], formatUZS(r.amount))}>
                                    Утвердить
                                  </Button>
                                </span>
                              </Show>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                    <Show when={canApprove() && approvable().length > 1}>
                      <Button
                        tone="primary"
                        icon="check"
                        loading={pending()}
                        onClick={async () => {
                          const list2 = approvable();
                          const sum = list2.reduce((a, x) => a + x.amount, 0);
                          const c = await confirm({ title: `Утвердить всё за ${day}?`, message: `${list2.length} погашений на ${formatUZS(sum)}. Подтверждаете, что деньги на месте?`, confirmText: 'Утвердить всё' });
                          if (c.ok) await approve(list2.map((x) => x.paymentId), `${list2.length} погаш. на ${formatUZS(sum)}`);
                        }}
                      >
                        Утвердить всё за день
                      </Button>
                    </Show>
                  </Card>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
    </Show>
  );
}
