import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { addDays, formatUZS, isoDate, ROLE_LABELS, todayISO } from '../../shared/format';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../shared/industry';
import type { Industry } from '../../shared/types';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery, createStoredSignal } from '../../solid/shared/hooks';
import { Icon } from '../../solid/shared/icons.solid';
import { useNavigate } from '../../solid/shared/router';
import { usePageRefresh } from '../../solid/shared/summary';
import { Card } from '../../solid/components/ui/parts.solid';
import { Busy, Badge, Button, Chips, EmptyState, ErrorState, SkeletonGrid, Toolbar, miniStat, useAction } from '../../solid/shared/ui';
import { DeltaPill, KpiCard } from '../reports/components/KpiCard.solid';
import { pctChange } from '../reports/components/kpi.classes';
import type { BusinessNumbers } from '../account';
import GroupsSection from '../groups/components/GroupsSection.solid';
import AddBusinessSheet from './components/AddBusinessSheet.solid';
import { rpc } from '../../shared/rpc';

type Preset = 'today' | 'yesterday' | '7d' | 'month' | 'prev_month';

function range(p: Preset): { from: string; to: string } {
  const today = todayISO();
  const d = new Date();
  switch (p) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case 'month':
      return { from: isoDate(new Date(d.getFullYear(), d.getMonth(), 1)), to: today };
    case 'prev_month':
      return { from: isoDate(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: isoDate(new Date(d.getFullYear(), d.getMonth(), 0)) };
  }
}

/** С чем сравниваем: «вчера», «позавчера», «прошлые 7 дн.» */
function prevWord(from: string, to: string): string {
  const days = Math.round((new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000) + 1;
  if (days > 1) return `прошлые ${days} дн.`;
  if (to === todayISO()) return 'вчера';
  if (to === addDays(todayISO(), -1)) return 'позавчера';
  return 'днём раньше';
}

const industryIcon = (i: Industry) => INDUSTRIES.find((x) => x.value === i)?.icon ?? 'grid';

/** Итог по всем бизнесам: те же карточки, что в отчёте, с изменением к прошлому периоду */
function TotalCards(props: { cur: BusinessNumbers; prev: BusinessNumbers; word: string }) {
  return (
    <div class="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 min-[900px]:grid-cols-4">
      <KpiCard icon="chart" label="Выручка" tone="in" value={formatUZS(props.cur.revenue)} pct={pctChange(props.cur.revenue, props.prev.revenue)} footnote={`${props.word}: ${formatUZS(props.prev.revenue)}`} />
      <KpiCard icon="wallet" label="Прибыль" value={formatUZS(props.cur.netProfit)} pct={pctChange(props.cur.netProfit, props.prev.netProfit)} footnote={`расходы ${formatUZS(props.cur.expenses)}`} />
      <KpiCard icon="cash" label="Наличные" value={formatUZS(props.cur.cashNet)} pct={pctChange(props.cur.cashNet, props.prev.cashNet)} footnote="в кассах за период" />
      <KpiCard icon="card" label="Карта" tone="card" value={formatUZS(props.cur.cardNet)} pct={pctChange(props.cur.cardNet, props.prev.cardNet)} footnote={`${props.cur.checks} чек. · средний ${formatUZS(props.cur.avgCheck)}`} />
    </div>
  );
}

/**
 * «Все мои бизнесы» (как platform.businesses.page.tsx): каждый бизнес отдельно (выручка, прибыль, касса, сравнение)
 * и итог. Цифры других бизнесов живыми данными не приходят (события — внутри одного бизнеса), поэтому сводка, как
 * и раньше, перечитывается раз в минуту; группы бизнесов — живые.
 */
export default function BusinessesPage() {
  const { user, switchBusiness } = useAuth();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const [preset, setPreset] = createStoredSignal<Preset>('tillo.businesses.preset', 'today');
  const r = createMemo(() => range(preset()));
  const ov = createLiveQuery({ source: r, fetch: (x) => rpc.account.overview({ from: x.from, to: x.to }), pollMs: 60000, key: 'businessId' });
  usePageRefresh(ov.refresh);
  const data = () => ov.data();
  const word = () => prevWord(r().from, r().to);
  const totalRevenue = () => data()?.total?.numbers.revenue ?? 0;
  const isOwner = () => user()?.role === 'owner';
  const [adding, setAdding] = createSignal(false);

  const open = (businessId: number, to: string) => {
    if (businessId === user()?.businessId) return navigate(to);
    void run(() => switchBusiness(businessId, to));
  };

  return (
    <div class="flex flex-col gap-3.5">
      {/* Кнопка — в строке «обновлено», как на других страницах */}
      <Toolbar updatedAt={ov.updatedAt()} onRefresh={ov.refresh}>
        <Show when={isOwner()}>
          <Button tone="secondary" size="sm" icon="plus" onClick={() => setAdding(true)}>
            Новый бизнес
          </Button>
        </Show>
      </Toolbar>
      <Chips
        scroll
        options={[
          { value: 'today', label: 'Сегодня' },
          { value: 'yesterday', label: 'Вчера' },
          { value: '7d', label: '7 дней' },
          { value: 'month', label: 'Этот месяц' },
          { value: 'prev_month', label: 'Прошлый месяц' },
        ]}
        value={preset()}
        onChange={setPreset}
      />

      <Busy on={ov.changing()} class="flex flex-col gap-3.5">
        <Show
          when={!(ov.error() && !data())}
          fallback={<ErrorState message={ov.error()} onRetry={ov.refresh} />}
        >
          <Show when={data()} fallback={<SkeletonGrid count={4} class="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 min-[900px]:grid-cols-4" />}>
            {(d) => (
              <Show when={d().businesses.length > 0} fallback={<EmptyState icon="inbox" title="Бизнесов нет" />}>
                <Show when={d().total && d().businesses.filter((b) => b.numbers).length > 1}>
                  <section class="flex flex-col gap-2">
                    <h2 class="text-[15px] font-bold">Все бизнесы вместе</h2>
                    <TotalCards cur={d().total!.numbers} prev={d().total!.previous} word={word()} />
                  </section>
                </Show>

                <For each={d().groups ?? []}>
                  {(g) => (
                    <Show when={g.total}>
                      <section class="flex flex-col gap-2">
                        <h2 class="text-[15px] font-bold">
                          Группа «{g.name}»{' '}
                          <span class="font-normal text-muted-foreground">
                            ·{' '}
                            {d()
                              .businesses.filter((b) => b.groupId === g.id)
                              .map((b) => b.name)
                              .join(', ')}
                          </span>
                        </h2>
                        <TotalCards cur={g.total!.numbers} prev={g.total!.previous} word={word()} />
                      </section>
                    </Show>
                  )}
                </For>

                <section class="flex flex-col gap-2">
                  <h2 class="text-[15px] font-bold">По бизнесам</h2>
                  <div class="grid grid-cols-[minmax(0,1fr)] gap-2.5 min-[900px]:grid-cols-2">
                    <For each={d().businesses}>
                      {(b) => {
                        const n = () => b.numbers;
                        const p = () => b.previous;
                        const share = () => (n() && totalRevenue() > 0 ? Math.round((n()!.revenue / totalRevenue()) * 100) : null);
                        return (
                          <Card class={cn('flex min-w-0 flex-col gap-3', b.current && 'border-primary')}>
                            <div class="flex min-w-0 items-center gap-3">
                              <span class={cn('grid size-10 shrink-0 place-items-center rounded-md', b.current ? 'bg-primary text-white' : 'bg-surface-2 text-muted-foreground')}>
                                <Icon name={industryIcon(b.industry)} size={20} />
                              </span>
                              <div class="min-w-0 flex-1">
                                <div class="truncate font-heading text-[16px] font-bold">{b.name}</div>
                                <div class="truncate text-[13px] text-muted-foreground">
                                  {INDUSTRY_LABELS[b.industry] ?? b.industry} · {ROLE_LABELS[b.role]}
                                </div>
                              </div>
                              <div class="flex shrink-0 flex-col items-end gap-1">
                                <Show when={b.current}>
                                  <Badge tone="accent">открыт сейчас</Badge>
                                </Show>
                                <Show when={b.blocked}>
                                  <Badge tone="danger">заблокирован</Badge>
                                </Show>
                                <Show when={b.shiftOpen !== null}>
                                  <Badge tone={b.shiftOpen ? 'success' : 'neutral'}>{b.shiftOpen ? 'смена открыта' : 'смена закрыта'}</Badge>
                                </Show>
                              </div>
                            </div>

                            <Show
                              when={n() && p()}
                              fallback={
                                <div class="text-[14px] text-muted-foreground">
                                  {b.blocked ? 'Бизнес заблокирован администратором системы.' : 'В этом бизнесе у вас нет права на отчёты — цифры не показываем.'}
                                </div>
                              }
                            >
                              <div class="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
                                <div class="flex min-w-0 flex-col">
                                  <span class="text-[13px] text-muted-foreground">Выручка</span>
                                  <b class="font-mono text-[22px] leading-[1.2] text-money-in tabular-nums">{formatUZS(n()!.revenue)}</b>
                                </div>
                                <div class="flex flex-col items-end gap-1 text-[12.5px] text-muted-foreground">
                                  <DeltaPill pct={pctChange(n()!.revenue, p()!.revenue)} />
                                  <span>
                                    {word()}: {formatUZS(p()!.revenue)}
                                    <Show when={share() !== null && d().businesses.length > 1}> · доля {share()}%</Show>
                                  </span>
                                </div>
                              </div>
                              <Show when={share() !== null && d().businesses.length > 1}>
                                <span class="block h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                                  <i class="block h-full rounded-[inherit] bg-primary" style={{ width: `${share()}%` }} />
                                </span>
                              </Show>
                              <div class="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">
                                <div class={miniStat}>
                                  <span>Прибыль</span>
                                  <b class={n()!.netProfit < 0 ? 'text-money-out' : undefined}>{formatUZS(n()!.netProfit)}</b>
                                </div>
                                <div class={miniStat}>
                                  <span>Чеков</span>
                                  <b>{n()!.checks}</b>
                                </div>
                                <div class={miniStat}>
                                  <span>Средний чек</span>
                                  <b>{formatUZS(n()!.avgCheck)}</b>
                                </div>
                                <div class={miniStat}>
                                  <span>Наличные</span>
                                  <b>{formatUZS(n()!.cashNet)}</b>
                                </div>
                                <div class={miniStat}>
                                  <span>Карта</span>
                                  <b>{formatUZS(n()!.cardNet)}</b>
                                </div>
                                <div class={miniStat}>
                                  <span>{b.debts !== null ? 'Долги клиентов' : 'Расходы'}</span>
                                  <b class={b.debts ? 'text-money-debt' : undefined}>{formatUZS(b.debts ?? n()!.expenses)}</b>
                                </div>
                              </div>
                            </Show>

                            <Show when={!b.blocked}>
                              <div class="flex gap-2">
                                <Show when={n()}>
                                  <Button tone="secondary" size="sm" icon="chart" onClick={() => open(b.businessId, '/reports')} disabled={pending()}>
                                    Отчёт
                                  </Button>
                                </Show>
                                <Button tone={b.current ? 'secondary' : 'primary'} size="sm" icon="arrowRight" onClick={() => open(b.businessId, '/')} disabled={pending()}>
                                  {b.current ? 'На пульт' : 'Перейти'}
                                </Button>
                              </div>
                            </Show>
                          </Card>
                        );
                      }}
                    </For>
                  </div>
                </section>
                <Show when={isOwner()}>
                  <GroupsSection onChanged={ov.refresh} />
                </Show>
              </Show>
            )}
          </Show>
        </Show>
      </Busy>
      <Show when={adding()}>
        <AddBusinessSheet onClose={() => setAdding(false)} onBack={() => setAdding(false)} />
      </Show>
    </div>
  );
}
