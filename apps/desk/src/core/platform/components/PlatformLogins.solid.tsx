/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import { formatAgo, formatDate, formatDateTime, formatTime, plural, ROLE_LABELS } from '../../../shared/format';
import { createMediaQuery } from '../../../solid/shared/hooks';
import { Badge, Chips, EmptyState, SearchBox, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, sectionTitle } from '../../../solid/shared/ui';
import DataTable from '../../../solid/shared/DataTable.solid';
import { NativeSelect } from '../../../solid/components/ui/parts.solid';
import { cn } from '@/lib/utils';
import type { rpc } from '../../../shared/rpc';

/** Входы платформы — ответ сервера как есть (rpc.platform.security) */
export type SecurityView = Awaited<ReturnType<typeof rpc.platform.security>>;
type PersonView = SecurityView['people'][number];
type DeviceView = PersonView['devices'][number];
type ClosedView = SecurityView['closed'][number];

const ago = (iso: string | null) => (iso ? formatAgo(Date.now() - new Date(iso).getTime()) : '—');
const roleText = (r: string) => ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r;
const sessionsText = (n: number) => `${n} ${plural(n, 'вход', 'входа', 'входов')}`;

function OnlineDot(props: { on: boolean }) {
  return (
    <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span class={cn('size-2 rounded-full', props.on ? 'bg-money-in shadow-[0_0_0_3px_rgba(46,204,113,0.18)]' : 'bg-faint')} />
      <span class={props.on ? 'text-money-in' : 'text-muted-foreground'}>{props.on ? 'в системе' : 'не в сети'}</span>
    </span>
  );
}

/** Устройства человека: браузер, адрес, сколько открытых входов и когда */
function DeviceList(props: { devices: DeviceView[] }) {
  return (
    <div class="flex flex-col divide-y divide-border rounded-md border border-border">
      <For each={props.devices}>
        {(d) => (
          <div class="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-3 py-2 text-[14px]">
            <b class="min-w-[160px]">{d.device}</b>
            <span class="min-w-[110px] font-mono text-[13px] text-muted-foreground">{d.ip ?? 'адрес не записан'}</span>
            <span class="tabular-nums">{sessionsText(d.count)}</span>
            <span class="text-muted-foreground">{d.count > 1 ? `с ${formatDateTime(d.firstAt)} по ${formatDateTime(d.lastAt)}` : `вошёл ${formatDateTime(d.lastAt)}`}</span>
          </div>
        )}
      </For>
    </div>
  );
}

const deviceSummary = (p: PersonView) => {
  const head = p.devices.slice(0, 2).map((d) => (d.count > 1 ? `${d.device} ×${d.count}` : d.device));
  return head.join(', ') + (p.devices.length > 2 ? ` и ещё ${p.devices.length - 2}` : '');
};

/**
 * Открытые входы — по людям: одна строка на человека, раскрывается до устройств.
 * Кто сейчас в системе — сверху. Клиентов, денег и долгов здесь нет.
 */
export function ActiveLogins(props: { view: SecurityView }) {
  const desktop = createMediaQuery('(min-width: 900px)');
  const [q, setQ] = createSignal('');
  const [onlyOnline, setOnlyOnline] = createSignal<'all' | 'online'>('all');
  const [business, setBusiness] = createSignal('');
  const businesses = () => [...new Set(props.view.people.map((p) => p.businessName ?? 'Система'))].sort((a, b) => a.localeCompare(b, 'ru'));
  const shown = () => {
    const needle = q().trim().toLowerCase();
    return props.view.people.filter(
      (p) =>
        (onlyOnline() === 'all' || p.online) &&
        (!business() || (p.businessName ?? 'Система') === business()) &&
        (!needle || [p.fullName, p.username, p.businessName].some((s) => s?.toLowerCase().includes(needle))),
    );
  };

  return (
    <section class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <SearchBox class="min-w-[220px] flex-1" placeholder="Имя, логин или бизнес" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Поиск по входам" />
        <div class="w-full min-[600px]:w-[240px]">
          <NativeSelect value={business()} onChange={(e) => setBusiness(e.currentTarget.value)} aria-label="Бизнес">
            <option value="">Все бизнесы</option>
            <For each={businesses()}>{(b) => <option value={b}>{b}</option>}</For>
          </NativeSelect>
        </div>
      </div>
      <Chips
        value={onlyOnline()}
        onChange={setOnlyOnline}
        options={[
          { value: 'all' as const, label: `Все · ${props.view.totals.people}` },
          { value: 'online' as const, label: `Сейчас в системе · ${props.view.totals.online}` },
        ]}
      />
      <Switch>
        <Match when={shown().length === 0}>
          <EmptyState
            icon="shield"
            title={props.view.people.length ? 'Никого не нашлось' : 'Открытых входов нет'}
            text={props.view.people.length ? 'Измените поиск или фильтр.' : 'Когда сотрудник войдёт, здесь появятся устройство и время.'}
          />
        </Match>
        <Match when={desktop()}>
          <DataTable
            rows={shown()}
            rowKey={(p) => p.userId}
            caption="Открытые входы по людям"
            expand={(p) => <DeviceList devices={p.devices} />}
            columns={[
              {
                key: 'who',
                title: 'Сотрудник',
                render: (p) => (
                  <span class="min-w-0">
                    <b class="block truncate">{p.fullName || p.username}</b>
                    <small class="block font-mono text-[12px] text-muted-foreground">{p.username}</small>
                  </span>
                ),
              },
              {
                key: 'biz',
                title: 'Бизнес · роль',
                width: '22%',
                render: (p) => (
                  <span class="min-w-0">
                    <span class="block truncate">{p.businessName ?? 'Система'}</span>
                    <small class="block text-[12px] text-muted-foreground">{roleText(p.role)}</small>
                  </span>
                ),
              },
              { key: 'dev', title: 'Устройства', width: '26%', render: (p) => <span class="line-clamp-2 text-[14px]">{deviceSummary(p)}</span> },
              { key: 'n', title: 'Входов', width: '90px', align: 'right', render: (p) => <span class="tabular-nums">{p.sessionCount}</span> },
              { key: 'seen', title: 'Активность', width: '150px', render: (p) => <span class="text-muted-foreground">{ago(p.lastSeenAt)}</span> },
              { key: 'on', title: '', width: '120px', render: (p) => <OnlineDot on={p.online} /> },
            ]}
          />
        </Match>
        <Match when={!desktop()}>
          <div class={cn(cardList, cardListCols)}>
            <For each={shown()}>
              {(p) => (
                <div {...cardItem()}>
                  <div class={itemMain}>
                    <div class={itemTitle}>
                      {p.fullName || p.username}
                      <span class="font-normal text-muted-foreground"> · {p.username}</span>
                    </div>
                    <div class={itemSub}>
                      {p.businessName ?? 'Система'} · {roleText(p.role)}
                    </div>
                    <div class={itemSub}>
                      {deviceSummary(p)} · {sessionsText(p.sessionCount)}
                    </div>
                    <div class={itemSub}>активность {ago(p.lastSeenAt)}</div>
                  </div>
                  <Show when={p.online}>
                    <Badge tone="success">в системе</Badge>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Match>
      </Switch>
    </section>
  );
}

const dayKey = (iso: string) => new Date(iso).toDateString();
function dayTitle(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Сегодня';
  if (d.toDateString() === y.toDateString()) return 'Вчера';
  return formatDate(iso);
}

interface ClosedGroup extends ClosedView {
  same: string;
  count: number;
  /** Самое раннее событие группы (список идёт от новых к старым) */
  firstAt: string;
}

const timeRange = (c: ClosedGroup) => (c.count > 1 && formatTime(c.firstAt) !== formatTime(c.revokedAt) ? `${formatTime(c.firstAt)}–${formatTime(c.revokedAt)}` : formatTime(c.revokedAt));

/** Закрытые за 7 дней — по дням: кто, откуда и почему вход закрылся */
export function ClosedLogins(props: { view: SecurityView }) {
  const desktop = createMediaQuery('(min-width: 900px)');
  const [q, setQ] = createSignal('');
  // Одинаковые события подряд (тот же человек, устройство и причина) — одной строкой «×5, 10:02–10:40»
  const days = createMemo(() => {
    const needle = q().trim().toLowerCase();
    const rows = props.view.closed.filter((c) => c.revokedAt && (!needle || [c.fullName, c.username, c.businessName, c.endedReason].some((s) => s?.toLowerCase().includes(needle))));
    const out: Array<{ key: string; title: string; rows: ClosedGroup[]; total: number }> = [];
    for (const c of rows) {
      const k = dayKey(c.revokedAt!);
      let day = out[out.length - 1];
      if (day?.key !== k) {
        day = { key: k, title: dayTitle(c.revokedAt!), rows: [], total: 0 };
        out.push(day);
      }
      day.total++;
      const same = `${c.username}|${c.businessName}|${c.device}|${c.ip}|${c.endedReason}`;
      const last = day.rows[day.rows.length - 1];
      if (last && last.same === same) {
        last.count++;
        last.firstAt = c.revokedAt!;
      } else day.rows.push({ ...c, same, count: 1, firstAt: c.revokedAt! });
    }
    return out;
  });

  return (
    <section class="flex flex-col gap-3">
      <SearchBox placeholder="Имя, логин, бизнес или причина" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Поиск по закрытым входам" />
      <Show when={days().length > 0} fallback={<EmptyState icon="shield" title={props.view.closed.length ? 'Ничего не нашлось' : 'За 7 дней входы не закрывались'} />}>
        <For each={days()}>
          {(d) => (
            <div class="flex flex-col gap-2">
              <div class={sectionTitle}>
                {d.title} <span class="font-normal text-muted-foreground">· {d.total}</span>
              </div>
              <Show
                when={desktop()}
                fallback={
                  <div class={cardList}>
                    <For each={d.rows}>
                      {(c) => (
                        <div {...cardItem()}>
                          <div class={itemMain}>
                            <div class={itemTitle}>
                              {timeRange(c)} · {c.fullName || c.username}
                            </div>
                            <div class={itemSub}>
                              {c.businessName ?? 'Система'} · {c.device} · {c.endedReason}
                              {c.count > 1 ? ` × ${c.count}` : ''}
                            </div>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                }
              >
                <DataTable
                  rows={d.rows}
                  rowKey={(c) => c.id}
                  caption={`Закрытые входы: ${d.title}`}
                  columns={[
                    { key: 't', title: 'Время', width: '120px', render: (c) => <b class="tabular-nums">{timeRange(c)}</b> },
                    {
                      key: 'who',
                      title: 'Сотрудник',
                      render: (c) => (
                        <span class="min-w-0">
                          <span class="block truncate">{c.fullName || c.username}</span>
                          <small class="block font-mono text-[12px] text-muted-foreground">{c.username}</small>
                        </span>
                      ),
                    },
                    { key: 'biz', title: 'Бизнес', width: '20%', render: (c) => c.businessName ?? 'Система' },
                    {
                      key: 'dev',
                      title: 'Устройство',
                      width: '20%',
                      render: (c) => (
                        <span>
                          {c.device}
                          <small class="block font-mono text-[12px] text-muted-foreground">{c.ip ?? ''}</small>
                        </span>
                      ),
                    },
                    { key: 'why', title: 'Почему закрыт', width: '16%', render: (c) => (c.count > 1 ? `${c.endedReason} × ${c.count}` : c.endedReason) },
                    { key: 'open', title: 'Был открыт', width: '130px', render: (c) => <span class="tabular-nums text-muted-foreground">{formatDateTime(c.createdAt)}</span> },
                  ]}
                />
              </Show>
            </div>
          )}
        </For>
      </Show>
    </section>
  );
}
