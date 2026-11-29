import { useState } from 'react';
import { formatAgo, formatDate, formatDateTime, formatTime, plural, ROLE_LABELS } from '../../../shared/format';
import { useMediaQuery } from '../../../shared/hooks';
import { Badge, Chips, EmptyState, SearchBox, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, sectionTitle } from '../../../shared/ui';
import DataTable from '../../../shared/DataTable';
import { cn } from '@/lib/utils';
import { NativeSelect } from '@/components/ui/native-select';

export interface DeviceView {
  device: string;
  ip: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
}

export interface PersonView {
  userId: number;
  username: string;
  fullName: string;
  role: keyof typeof ROLE_LABELS;
  businessId: number | null;
  businessName: string | null;
  lastSeenAt: string | null;
  online: boolean;
  sessionCount: number;
  devices: DeviceView[];
}

export interface ClosedView {
  id: number;
  username: string;
  fullName: string;
  role: keyof typeof ROLE_LABELS;
  businessName: string | null;
  createdAt: string;
  revokedAt: string | null;
  endedReason: string;
  device: string;
  ip: string | null;
}

export interface SecurityView {
  totals: { openSessions: number; people: number; online: number };
  people: PersonView[];
  closed: ClosedView[];
  locked: Array<{ username: string; role: keyof typeof ROLE_LABELS; businessName: string | null; failedLogins: number; lockedUntil: string }>;
}

const ago = (iso: string | null) => (iso ? formatAgo(Date.now() - new Date(iso).getTime()) : '—');
const roleText = (r: string) => ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r;
const sessionsText = (n: number) => `${n} ${plural(n, 'вход', 'входа', 'входов')}`;

function OnlineDot({ on }: { on: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={cn('size-2 rounded-full', on ? 'bg-money-in shadow-[0_0_0_3px_rgba(46,204,113,0.18)]' : 'bg-faint')} />
      <span className={on ? 'text-money-in' : 'text-muted-foreground'}>{on ? 'в системе' : 'не в сети'}</span>
    </span>
  );
}

/** Устройства человека: браузер, адрес, сколько открытых входов и когда */
function DeviceList({ devices }: { devices: DeviceView[] }) {
  return (
    <div className="flex flex-col divide-y divide-border rounded-md border border-border">
      {devices.map((d) => (
        <div key={`${d.device}|${d.ip}`} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-3 py-2 text-[14px]">
          <b className="min-w-[160px]">{d.device}</b>
          <span className="min-w-[110px] font-mono text-[13px] text-muted-foreground">{d.ip ?? 'адрес не записан'}</span>
          <span className="tabular-nums">{sessionsText(d.count)}</span>
          <span className="text-muted-foreground">
            {d.count > 1 ? `с ${formatDateTime(d.firstAt)} по ${formatDateTime(d.lastAt)}` : `вошёл ${formatDateTime(d.lastAt)}`}
          </span>
        </div>
      ))}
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
export function ActiveLogins({ view }: { view: SecurityView }) {
  const desktop = useMediaQuery('(min-width: 900px)');
  const [q, setQ] = useState('');
  const [onlyOnline, setOnlyOnline] = useState<'all' | 'online'>('all');
  const [business, setBusiness] = useState('');
  const businesses = [...new Set(view.people.map((p) => p.businessName ?? 'Система'))].sort((a, b) => a.localeCompare(b, 'ru'));
  const needle = q.trim().toLowerCase();
  const shown = view.people.filter(
    (p) =>
      (onlyOnline === 'all' || p.online) &&
      (!business || (p.businessName ?? 'Система') === business) &&
      (!needle || [p.fullName, p.username, p.businessName].some((s) => s?.toLowerCase().includes(needle))),
  );

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox className="min-w-[220px] flex-1" placeholder="Имя, логин или бизнес" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск по входам" />
        <div className="w-full min-[600px]:w-[240px]">
          <NativeSelect value={business} onChange={(e) => setBusiness(e.target.value)} aria-label="Бизнес">
            <option value="">Все бизнесы</option>
            {businesses.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      <Chips
        value={onlyOnline}
        onChange={setOnlyOnline}
        options={[
          { value: 'all', label: `Все · ${view.totals.people}` },
          { value: 'online', label: `Сейчас в системе · ${view.totals.online}` },
        ]}
      />
      {shown.length === 0 ? (
        <EmptyState icon="shield" title={view.people.length ? 'Никого не нашлось' : 'Открытых входов нет'} text={view.people.length ? 'Измените поиск или фильтр.' : 'Когда сотрудник войдёт, здесь появятся устройство и время.'} />
      ) : desktop ? (
        <DataTable
          rows={shown}
          rowKey={(p) => p.userId}
          caption="Открытые входы по людям"
          expand={(p) => <DeviceList devices={p.devices} />}
          columns={[
            {
              key: 'who',
              title: 'Сотрудник',
              render: (p) => (
                <span className="min-w-0">
                  <b className="block truncate">{p.fullName || p.username}</b>
                  <small className="block font-mono text-[12px] text-muted-foreground">{p.username}</small>
                </span>
              ),
            },
            {
              key: 'biz',
              title: 'Бизнес · роль',
              width: '22%',
              render: (p) => (
                <span className="min-w-0">
                  <span className="block truncate">{p.businessName ?? 'Система'}</span>
                  <small className="block text-[12px] text-muted-foreground">{roleText(p.role)}</small>
                </span>
              ),
            },
            { key: 'dev', title: 'Устройства', width: '26%', render: (p) => <span className="line-clamp-2 text-[14px]">{deviceSummary(p)}</span> },
            { key: 'n', title: 'Входов', width: '90px', align: 'right', render: (p) => <span className="tabular-nums">{p.sessionCount}</span> },
            { key: 'seen', title: 'Активность', width: '150px', render: (p) => <span className="text-muted-foreground">{ago(p.lastSeenAt)}</span> },
            { key: 'on', title: '', width: '120px', render: (p) => <OnlineDot on={p.online} /> },
          ]}
        />
      ) : (
        <div className={cn(cardList, cardListCols)}>
          {shown.map((p) => (
            <div {...cardItem()} key={p.userId}>
              <div className={itemMain}>
                <div className={itemTitle}>
                  {p.fullName || p.username}
                  <span className="font-normal text-muted-foreground"> · {p.username}</span>
                </div>
                <div className={itemSub}>
                  {p.businessName ?? 'Система'} · {roleText(p.role)}
                </div>
                <div className={itemSub}>
                  {deviceSummary(p)} · {sessionsText(p.sessionCount)}
                </div>
                <div className={itemSub}>активность {ago(p.lastSeenAt)}</div>
              </div>
              {p.online ? <Badge tone="success">в системе</Badge> : null}
            </div>
          ))}
        </div>
      )}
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
export function ClosedLogins({ view }: { view: SecurityView }) {
  const desktop = useMediaQuery('(min-width: 900px)');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const rows = view.closed.filter((c) => c.revokedAt && (!needle || [c.fullName, c.username, c.businessName, c.endedReason].some((s) => s?.toLowerCase().includes(needle))));
  // Одинаковые события подряд (тот же человек, устройство и причина) — одной строкой «×5, 10:02–10:40»
  const days: Array<{ key: string; title: string; rows: ClosedGroup[]; total: number }> = [];
  for (const c of rows) {
    const k = dayKey(c.revokedAt!);
    let day = days[days.length - 1];
    if (day?.key !== k) {
      day = { key: k, title: dayTitle(c.revokedAt!), rows: [], total: 0 };
      days.push(day);
    }
    day.total++;
    const same = `${c.username}|${c.businessName}|${c.device}|${c.ip}|${c.endedReason}`;
    const last = day.rows[day.rows.length - 1];
    if (last && last.same === same) {
      last.count++;
      last.firstAt = c.revokedAt!;
    } else day.rows.push({ ...c, same, count: 1, firstAt: c.revokedAt! });
  }

  return (
    <section className="flex flex-col gap-3">
      <SearchBox placeholder="Имя, логин, бизнес или причина" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск по закрытым входам" />
      {days.length === 0 ? (
        <EmptyState icon="shield" title={view.closed.length ? 'Ничего не нашлось' : 'За 7 дней входы не закрывались'} />
      ) : (
        days.map((d) => (
          <div key={d.key} className="flex flex-col gap-2">
            <div className={sectionTitle}>
              {d.title} <span className="font-normal text-muted-foreground">· {d.total}</span>
            </div>
            {desktop ? (
              <DataTable
                rows={d.rows}
                rowKey={(c) => c.id}
                caption={`Закрытые входы: ${d.title}`}
                columns={[
                  { key: 't', title: 'Время', width: '120px', render: (c) => <b className="tabular-nums">{timeRange(c)}</b> },
                  {
                    key: 'who',
                    title: 'Сотрудник',
                    render: (c) => (
                      <span className="min-w-0">
                        <span className="block truncate">{c.fullName || c.username}</span>
                        <small className="block font-mono text-[12px] text-muted-foreground">{c.username}</small>
                      </span>
                    ),
                  },
                  { key: 'biz', title: 'Бизнес', width: '20%', render: (c) => c.businessName ?? 'Система' },
                  { key: 'dev', title: 'Устройство', width: '20%', render: (c) => <span>{c.device}<small className="block font-mono text-[12px] text-muted-foreground">{c.ip ?? ''}</small></span> },
                  { key: 'why', title: 'Почему закрыт', width: '16%', render: (c) => (c.count > 1 ? `${c.endedReason} × ${c.count}` : c.endedReason) },
                  { key: 'open', title: 'Был открыт', width: '130px', render: (c) => <span className="tabular-nums text-muted-foreground">{formatDateTime(c.createdAt)}</span> },
                ]}
              />
            ) : (
              <div className={cardList}>
                {d.rows.map((c) => (
                  <div {...cardItem()} key={c.id}>
                    <div className={itemMain}>
                      <div className={itemTitle}>
                        {timeRange(c)} · {c.fullName || c.username}
                      </div>
                      <div className={itemSub}>
                        {c.businessName ?? 'Система'} · {c.device} · {c.endedReason}{c.count > 1 ? ` × ${c.count}` : ''}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))
      )}
    </section>
  );
}
