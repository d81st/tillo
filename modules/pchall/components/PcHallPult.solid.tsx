import { createEffect, For, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime, formatUZS, plural } from '@/shared/format';
import type { PultCtx } from '@/shared/screens';
import { panelActions, panelHead, panelTitle, rise } from '@modules/pult/pult.classes';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { useNavigate } from '@/solid/shared/router';
import { Card } from '@/solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, ErrorState, Skeleton } from '@/solid/shared/ui';
import { pcHall } from '../pchall.data';
import PcGrid from './PcGrid.solid';

/**
 * Пульт: ПК-зал — занятость компьютеров, связь с кассой, день, балансы гостей и последние смены кассы
 * (учебник, глава 37). Раньше всё это было только в настройках, и владелец ПК-клуба на пульте компьютеров не видел.
 */
export default function PcHallPult(props: PultCtx) {
  const navigate = useNavigate();
  const q = createLiveQuery(pcHall);
  createEffect(on(() => props.refreshKey, (k) => void (k && q.refresh()), { defer: true }));
  const pcs = () => q.data()?.pcs ?? [];
  const busy = () => pcs().filter((p) => p.status === 'busy').length;
  const linked = () => (q.data()?.apps ?? []).filter((a) => a.status === 'active');
  const online = () => linked().some((a) => a.online);

  return (
    <Card as="section" class={cn('flex min-w-0 flex-col gap-3', rise)} style={{ '--i': 2 }}>
      <div class={panelHead}>
        <h2 class={panelTitle}>
          <Icon name="pc" size={16} />
          ПК-зал
          <Show when={pcs().length > 0}>
            <span class="text-muted-foreground normal-case">
              {busy()} из {pcs().length} занято
            </span>
          </Show>
        </h2>
        <div class={panelActions}>
          <Show when={linked().length > 0}>
            <Badge tone={online() ? 'success' : 'danger'}>{online() ? 'касса на связи' : 'касса не на связи'}</Badge>
          </Show>
          <Button tone="ghost" size="sm" onClick={() => navigate('/settings?tab=pchall')}>
            Подробнее
          </Button>
        </div>
      </div>
      <Show when={!q.error()} fallback={<ErrorState message={q.error()} onRetry={q.refresh} />}>
        <Show when={q.data()} fallback={<Skeleton lines={4} />}>
          {(v) => (
            <Show
              when={pcs().length > 0}
              fallback={<EmptyState icon="pc" title="Компьютеров пока нет" text="Подключите кассу ПК-зала кодом: «Настройки» → «ПК-зал». Компьютеры появятся здесь сами." />}
            >
              <PcGrid pcs={pcs()} />
              <div class="flex flex-wrap gap-x-5 gap-y-1 text-[14px]">
                <span>
                  Сегодня: {v().today.sessions} {plural(v().today.sessions, 'сессия', 'сессии', 'сессий')} · <b class="tabular-nums">{formatUZS(v().today.revenue)}</b>
                </span>
                <span class="text-muted-foreground">
                  На балансах гостей: <b class="text-foreground tabular-nums">{formatUZS(v().balances.total)}</b> у {v().balances.guests} {plural(v().balances.guests, 'гостя', 'гостей', 'гостей')}
                </span>
              </div>
              <Show when={v().shifts.length > 0}>
                <div class="flex flex-col divide-y divide-border rounded-md border border-border">
                  <For each={v().shifts.slice(0, 3)}>
                    {(s) => (
                      <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-[13px]">
                        <span class="min-w-0 flex-1">
                          Смена до {formatDateTime(s.closedAt)} · {s.closedBy || s.openedBy}
                          <span class="block text-muted-foreground">
                            наличные {formatUZS(s.cashNet)} · карта {formatUZS(s.cardNet)} · {s.sessions} {plural(s.sessions, 'сессия', 'сессии', 'сессий')}
                            {s.collected ? ` · забрали из кассы ${formatUZS(s.collected)}` : ''}
                          </span>
                        </span>
                        <Badge tone={s.discrepancy < 0 ? 'danger' : 'success'}>
                          {s.discrepancy === 0 ? 'касса сошлась' : `${s.discrepancy < 0 ? 'недостача' : 'излишек'} ${formatUZS(Math.abs(s.discrepancy))}`}
                        </Badge>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          )}
        </Show>
      </Show>
    </Card>
  );
}
