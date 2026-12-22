import { For, Show } from 'solid-js';
import { formatAgo } from '../../../shared/format';
import { rpc } from '../../../shared/rpc';
import DataTable from '../../../solid/shared/DataTable.solid';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Button, ErrorState, Skeleton, kpi, kpiLabel, kpiSub, kpiValue } from '../../../solid/shared/ui';

/**
 * Скорость сервера (учебник, глава 31): что тормозит — по замерам, а не наугад. С последней выкатки, только в памяти
 * сервера, без данных бизнесов: имя функции или адреса, время ответа, медленные запросы к базе (текст без значений).
 */
export default function PlatformPerformance() {
  const q = createLiveQuery({ queryKey: ['platform.performance'], fetch: () => rpc.platform.performance(), pollMs: 30_000, refreshMs: 30_000 });
  const ms = (n: number) => `${n.toLocaleString('ru-RU')} мс`;
  return (
    <Show when={!q.error()} fallback={<ErrorState message={q.error()} onRetry={q.refresh} />}>
      <Show when={q.data()} fallback={<Skeleton lines={6} />}>
        {(v) => (
          <div class="flex flex-col gap-3">
            <p class="text-[13px] text-muted-foreground">
              С последней выкатки ({formatAgo(Date.now() - Date.parse(v().since))}) — {v().requests.toLocaleString('ru-RU')} запросов. Счёт ведёт сервер в памяти: после
              выкатки начинается заново. Данных бизнесов здесь нет.
            </p>
            <div class="grid grid-cols-2 gap-3 min-[900px]:grid-cols-4">
              <div class={kpi()}>
                <span class={kpiLabel}>Цикл событий</span>
                <b class={kpiValue}>{ms(v().eventLoop.p99Ms)}</b>
                <span class={kpiSub}>99% задержек; занят процессор — растёт</span>
              </div>
              <div class={kpi()}>
                <span class={kpiLabel}>Ожидание соединения с базой</span>
                <b class={kpiValue}>{ms(v().poolWait.avgMs)}</b>
                <span class={kpiSub}>
                  дольше 50 мс — {v().poolWait.over50} раз, макс. {ms(v().poolWait.maxMs)}
                </span>
              </div>
              <div class={kpi()}>
                <span class={kpiLabel}>Память сервера</span>
                <b class={kpiValue}>{v().memory.rssMb} МБ</b>
                <span class={kpiSub}>из них данные — {v().memory.heapMb} МБ</span>
              </div>
              <div class={kpi()}>
                <span class={kpiLabel}>Медленных запросов к базе</span>
                <b class={kpiValue}>{v().slowQueries.length}</b>
                <span class={kpiSub}>видов, дольше 150 мс</span>
              </div>
            </div>
            <Card class="flex flex-col gap-2">
              <CardTitle>Функции и адреса — по общему времени</CardTitle>
              <DataTable
                rows={v().calls}
                rowKey={(r) => r.key}
                caption="Время ответа функций и адресов сервера"
                columns={[
                  { key: 'key', title: 'Функция или адрес', render: (r) => <span class="break-all font-mono text-[13px]">{r.key.replace('POST /api/rpc/', 'rpc ')}</span> },
                  { key: 'n', title: 'Вызовов', width: '90px', align: 'right', render: (r) => <span class="tabular-nums">{r.count.toLocaleString('ru-RU')}</span> },
                  { key: 'p50', title: 'Медиана', width: '100px', align: 'right', render: (r) => <span class="tabular-nums">{ms(r.p50Ms)}</span> },
                  { key: 'p95', title: '95%', width: '100px', align: 'right', render: (r) => <span class="tabular-nums">{ms(r.p95Ms)}</span> },
                  { key: 'max', title: 'Макс.', width: '100px', align: 'right', render: (r) => <span class="tabular-nums text-muted-foreground">{ms(r.maxMs)}</span> },
                  { key: 'err', title: 'Сбоев', width: '80px', align: 'right', render: (r) => <span class={r.errors ? 'font-bold text-money-out' : 'text-muted-foreground'}>{r.errors}</span> },
                ]}
              />
            </Card>
            <Card class="flex flex-col gap-2">
              <CardTitle>Медленные запросы к базе</CardTitle>
              <Show when={v().slowQueries.length} fallback={<p class="text-[14px] text-muted-foreground">Ни одного запроса дольше 150 мс.</p>}>
                <ul class="flex flex-col gap-2">
                  <For each={v().slowQueries}>
                    {(s) => (
                      <li class="flex flex-col gap-1 border-b border-border pb-2 last:border-0">
                        <code class="break-all text-[12px] text-muted-foreground">{s.sql}</code>
                        <span class="text-[13px]">
                          {s.count} раз · в среднем {ms(s.avgMs)} · макс. {ms(s.maxMs)} · последний {formatAgo(Date.now() - Date.parse(s.lastAt))}
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Card>
            <div>
              <Button size="sm" tone="ghost" icon="refresh" onClick={() => void q.refresh()}>
                Обновить
              </Button>
            </div>
          </div>
        )}
      </Show>
    </Show>
  );
}
