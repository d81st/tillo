/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatNumber, formatPhone, formatUZS } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Badge, ErrorState, Segmented, Sheet, Skeleton, lineLabel, lineRow, lineStack, lineValue } from '../../../solid/shared/ui';
import * as trustApi from '../trust.api';

type Filter = 'all' | 'below' | 'debtors';

/**
 * У кого сколько баллов (как TrustOverviewSheet.tsx): перед включением программы видно, кто окажется ниже порога —
 * особенно те, у кого уже есть долг. Считается по текущим настройкам, даже если программа ещё выключена.
 * Живые данные: изменили порог или уровни (тема trust), появился долг или оплата — список пересчитается сам.
 */
export default function TrustOverviewSheet(props: { onClose: () => void }) {
  const q = createLiveQuery({ fetch: () => trustApi.overview(), topics: ['trust', 'customers', 'debts'] });
  const [filter, setFilter] = createSignal<Filter>('all');
  const [search, setSearch] = createSignal('');
  const rows = () => {
    const needle = search().trim().toLowerCase();
    const f = filter();
    return (q.data()?.rows ?? [])
      .filter((r) => (f === 'below' ? !r.debtOpen : f === 'debtors' ? !r.debtOpen && r.debt > 0 : true))
      .filter((r) => !needle || r.name.toLowerCase().includes(needle) || (r.phone ?? '').replace(/\D/g, '').includes(needle.replace(/\D/g, '') || '\u0000'));
  };
  return (
    <Sheet title="У кого сколько баллов" onClose={props.onClose}>
      <Show when={!q.error()} fallback={<ErrorState message={q.error()} onRetry={() => void q.refresh()} />}>
        <Show when={q.data()} fallback={<Skeleton lines={6} />}>
          {(d) => (
            <>
              <div class="text-[14px] text-muted-foreground">
                Порог для долга — {formatNumber(d().debtMin)} баллов. {d().on ? '' : 'Программа выключена: так будет, когда её включите. '}
                Ниже порога: <b class="text-foreground">{d().below}</b> из {d().total}
                <Show when={d().debtorsBelow > 0}>
                  , из них с долгом <b class="text-money-out">{d().debtorsBelow}</b> — им новый долг будет закрыт.
                </Show>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <For each={d().byLevel}>
                  {(l) => (
                    <Badge tone="neutral">
                      {l.name}: {l.count}
                    </Badge>
                  )}
                </For>
              </div>
              <Segmented
                block
                value={filter()}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'Все' },
                  { value: 'below', label: 'Ниже порога' },
                  { value: 'debtors', label: 'С долгом ниже' },
                ]}
              />
              <Input type="search" value={search()} placeholder="Имя или телефон" aria-label="Поиск клиента" onInput={(e) => setSearch(e.currentTarget.value)} />
              <Show when={rows().length > 0} fallback={<div class="py-6 text-center text-muted-foreground">{d().total === 0 ? 'Клиентов пока нет' : 'Никого не найдено'}</div>}>
                <div class={lineStack}>
                  <For each={rows()}>
                    {(r) => (
                      <div {...lineRow('sub')}>
                        <span class={lineLabel}>
                          {r.name}
                          <small>
                            {r.level}
                            {r.phone ? ` · ${formatPhone(r.phone)}` : ''}
                            {r.debt > 0 ? ` · долг ${formatUZS(r.debt)}` : ''}
                          </small>
                        </span>
                        <span class={cn(lineValue, 'flex items-center gap-2')}>
                          <Show when={!r.debtOpen}>
                            <Badge tone={r.debt > 0 ? 'danger' : 'neutral'}>ниже порога</Badge>
                          </Show>
                          <b class="tabular-nums">{formatNumber(r.points)}</b>
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </Sheet>
  );
}
