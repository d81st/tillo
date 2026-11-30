import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { usePolling, useStoredState } from '../../shared/hooks';
import { addDays, formatUZS, isoDate, ROLE_LABELS, todayISO } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../shared/industry';
import { usePageRefresh } from '../../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, SkeletonGrid, Toolbar, miniStat, useAction } from '../../shared/ui';
import type { AccountOverview, BusinessNumbers } from '../account';
import type { Industry } from '../../shared/types';
import { KpiCard, DeltaPill, pctChange } from '../reports';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { accountApi } from '../account';
import { GroupsSection } from '../groups';
import { AddBusinessSheet } from './components/BusinessSwitcher';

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
function TotalCards({ cur, prev, word }: { cur: BusinessNumbers; prev: BusinessNumbers; word: string }) {
  return (
    <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 min-[900px]:grid-cols-4">
      <KpiCard icon="chart" label="Выручка" tone="in" value={formatUZS(cur.revenue)} pct={pctChange(cur.revenue, prev.revenue)} footnote={`${word}: ${formatUZS(prev.revenue)}`} />
      <KpiCard icon="wallet" label="Прибыль" value={formatUZS(cur.netProfit)} pct={pctChange(cur.netProfit, prev.netProfit)} footnote={`расходы ${formatUZS(cur.expenses)}`} />
      <KpiCard icon="cash" label="Наличные" value={formatUZS(cur.cashNet)} pct={pctChange(cur.cashNet, prev.cashNet)} footnote="в кассах за период" />
      <KpiCard icon="card" label="Карта" tone="card" value={formatUZS(cur.cardNet)} pct={pctChange(cur.cardNet, prev.cardNet)} footnote={`${cur.checks} чек. · средний ${formatUZS(cur.avgCheck)}`} />
    </div>
  );
}

/**
 * «Все мои бизнесы»: каждый бизнес отдельно (выручка, прибыль, касса, сравнение) и итог.
 * Цифры каждого бизнеса сервер считает внутри этого бизнеса — только там, где есть право на отчёты.
 */
export default function BusinessesPage() {
  const { user, switchBusiness } = useAuth();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const [preset, setPreset] = useStoredState<Preset>('tillo.businesses.preset', 'today');
  const r = range(preset);
  const ov = usePolling(() => accountApi.loadOverview<AccountOverview>(r.from, r.to), 60000, [r.from, r.to]);
  usePageRefresh(ov.refresh);
  const data = ov.data;
  const word = prevWord(r.from, r.to);
  const totalRevenue = data?.total?.numbers.revenue ?? 0;
  const isOwner = user?.role === 'owner';
  const [adding, setAdding] = useState(false);

  const open = (businessId: number, to: string) => {
    if (businessId === user?.businessId) return navigate(to);
    void run(() => switchBusiness(businessId, to));
  };

  return (
    <div className="flex flex-col gap-3.5">
      {/* Кнопка — в строке «обновлено», как на других страницах */}
      <Toolbar updatedAt={ov.updatedAt} onRefresh={ov.refresh}>
        {isOwner && (
          <Button tone="secondary" size="sm" icon="plus" onClick={() => setAdding(true)}>
            Новый бизнес
          </Button>
        )}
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
        value={preset}
        onChange={setPreset}
      />

      {ov.error && !data ? (
        <ErrorState message={ov.error} onRetry={ov.refresh} />
      ) : !data ? (
        <SkeletonGrid count={4} className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 min-[900px]:grid-cols-4" />
      ) : data.businesses.length === 0 ? (
        <EmptyState icon="inbox" title="Бизнесов нет" />
      ) : (
        <>
          {data.total && data.businesses.filter((b) => b.numbers).length > 1 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-[15px] font-bold">Все бизнесы вместе</h2>
              <TotalCards cur={data.total.numbers} prev={data.total.previous} word={word} />
            </section>
          )}

          {(data.groups ?? []).map((g) =>
            g.total ? (
              <section key={g.id} className="flex flex-col gap-2">
                <h2 className="text-[15px] font-bold">
                  Группа «{g.name}» <span className="font-normal text-muted-foreground">· {data.businesses.filter((b) => b.groupId === g.id).map((b) => b.name).join(', ')}</span>
                </h2>
                <TotalCards cur={g.total.numbers} prev={g.total.previous} word={word} />
              </section>
            ) : null,
          )}

          <section className="flex flex-col gap-2">
            <h2 className="text-[15px] font-bold">По бизнесам</h2>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 min-[900px]:grid-cols-2">
              {data.businesses.map((b) => {
                const n = b.numbers;
                const p = b.previous;
                const share = n && totalRevenue > 0 ? Math.round((n.revenue / totalRevenue) * 100) : null;
                return (
                  <Card key={b.businessId} className={cn('flex min-w-0 flex-col gap-3', b.current && 'border-primary')}>
                    <div className="flex min-w-0 items-center gap-3">
                      <span className={cn('grid size-10 shrink-0 place-items-center rounded-md', b.current ? 'bg-primary text-white' : 'bg-surface-2 text-muted-foreground')}>
                        <Icon name={industryIcon(b.industry)} size={20} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-heading text-[16px] font-bold">{b.name}</div>
                        <div className="truncate text-[13px] text-muted-foreground">
                          {INDUSTRY_LABELS[b.industry] ?? b.industry} · {ROLE_LABELS[b.role]}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {b.current && <Badge tone="accent">открыт сейчас</Badge>}
                        {b.blocked && <Badge tone="danger">заблокирован</Badge>}
                        {b.shiftOpen !== null && <Badge tone={b.shiftOpen ? 'success' : 'neutral'}>{b.shiftOpen ? 'смена открыта' : 'смена закрыта'}</Badge>}
                      </div>
                    </div>

                    {n && p ? (
                      <>
                        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
                          <div className="flex min-w-0 flex-col">
                            <span className="text-[13px] text-muted-foreground">Выручка</span>
                            <b className="font-mono text-[22px] leading-[1.2] text-money-in tabular-nums">{formatUZS(n.revenue)}</b>
                          </div>
                          <div className="flex flex-col items-end gap-1 text-[12.5px] text-muted-foreground">
                            <DeltaPill pct={pctChange(n.revenue, p.revenue)} />
                            <span>
                              {word}: {formatUZS(p.revenue)}
                              {share !== null && data.businesses.length > 1 && <> · доля {share}%</>}
                            </span>
                          </div>
                        </div>
                        {share !== null && data.businesses.length > 1 && (
                          <span className="block h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                            <i className="block h-full rounded-[inherit] bg-primary" style={{ width: `${share}%` }} />
                          </span>
                        )}
                        <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">
                          <div className={miniStat}>
                            <span>Прибыль</span>
                            <b className={n.netProfit < 0 ? 'text-money-out' : undefined}>{formatUZS(n.netProfit)}</b>
                          </div>
                          <div className={miniStat}>
                            <span>Чеков</span>
                            <b>{n.checks}</b>
                          </div>
                          <div className={miniStat}>
                            <span>Средний чек</span>
                            <b>{formatUZS(n.avgCheck)}</b>
                          </div>
                          <div className={miniStat}>
                            <span>Наличные</span>
                            <b>{formatUZS(n.cashNet)}</b>
                          </div>
                          <div className={miniStat}>
                            <span>Карта</span>
                            <b>{formatUZS(n.cardNet)}</b>
                          </div>
                          <div className={miniStat}>
                            <span>{b.debts !== null ? 'Долги клиентов' : 'Расходы'}</span>
                            <b className={b.debts ? 'text-money-debt' : undefined}>{formatUZS(b.debts ?? n.expenses)}</b>
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="text-[14px] text-muted-foreground">
                        {b.blocked ? 'Бизнес заблокирован администратором системы.' : 'В этом бизнесе у вас нет права на отчёты — цифры не показываем.'}
                      </div>
                    )}

                    {!b.blocked && (
                      <div className="flex gap-2">
                        {n && (
                          <Button tone="secondary" size="sm" icon="chart" onClick={() => open(b.businessId, '/reports')} disabled={pending}>
                            Отчёт
                          </Button>
                        )}
                        <Button tone={b.current ? 'secondary' : 'primary'} size="sm" icon="arrowRight" onClick={() => open(b.businessId, '/')} disabled={pending}>
                          {b.current ? 'На пульт' : 'Перейти'}
                        </Button>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          </section>
          {isOwner && <GroupsSection onChanged={ov.refresh} />}
        </>
      )}
      {adding && <AddBusinessSheet onClose={() => setAdding(false)} onBack={() => setAdding(false)} />}
    </div>
  );
}
