/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { formatUZS, plural } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { cardItem, cardList, itemMain, itemSub, itemTitle } from '../../../solid/shared/ui';
import type { MasterEarning } from '../salon.types';
import * as salonApi from '../salon.api';

/** Отчёт: заработок мастеров за тот же период (живой — тема salon: оплаченный визит меняет заработок сразу) */
export default function SalonMastersCard(props: { query: string }) {
  const q = createLiveQuery({ source: () => props.query, fetch: (query) => salonApi.listEarningsFor<MasterEarning[]>(query), topics: ['salon'], pollMs: 60000, key: 'masterId' });
  const earnings = () => q.data() ?? [];
  return (
    <Show when={earnings().length > 0}>
      <Card>
        <CardTitle>
          <Icon name="scissors" size={20} /> Мастера
        </CardTitle>
        <div class={cardList}>
          <For each={earnings()}>
            {(e) => (
              <div {...cardItem()} style={{ background: 'var(--surface-2)' }}>
                <div class={itemMain}>
                  <div class={itemTitle}>{e.name}</div>
                  <div class={itemSub}>
                    {e.visits} {plural(e.visits, 'клиент', 'клиента', 'клиентов')} · услуги {formatUZS(e.services)}
                    {e.products ? ` · товары ${formatUZS(e.products)}` : ''}
                  </div>
                </div>
                <div class="flex flex-col items-end">
                  <b class="tabular-nums">{formatUZS(e.commission)}</b>
                  <span class="text-[12px] text-muted-foreground">мастеру</span>
                </div>
              </div>
            )}
          </For>
        </div>
      </Card>
    </Show>
  );
}
