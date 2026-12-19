/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime, formatUZS, plural } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { useLocation, useNavigate } from '../../../solid/shared/router';
import { usePageRefresh } from '../../../solid/shared/summary';
import { Card } from '../../../solid/components/ui/parts.solid';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Menu,
  Segmented,
  Skeleton,
  Toolbar,
  cardItem,
  cardList,
  cardListCols,
  itemMain,
  itemSide,
  itemSub,
  itemTitle,
  lineLabel,
  lineRow,
  lineStack,
  lineValue,
  useAction,
  useConfirm,
  type MenuItem,
} from '../../../solid/shared/ui';
import { KpiCard } from '../../../core/reports/components/KpiCard.solid';
import Bracket from './components/Bracket.solid';
import MatchSheet from './components/MatchSheet.solid';
import { FeeSheet, PrizeSheet, StartSheet, TeamSheet, TournamentSheet } from './components/TournamentSheets.solid';
import { PLACE_MEDAL, STATUS, formatText, nextUp, teamMap } from './tournaments.model';
import type { Match as GameMatch, Team, Tournament, TournamentDetail } from './tournaments.types';
import * as tournamentsApi from './tournaments.api';

type SheetState =
  | { kind: 'edit' }
  | { kind: 'team'; team: Team | null }
  | { kind: 'fee'; team: Team }
  | { kind: 'start' }
  | { kind: 'match'; match: GameMatch }
  | { kind: 'prize' }
  | null;

function TournamentRow(props: { t: Tournament; onOpen: () => void }) {
  const t = props.t;
  return (
    <button type="button" {...cardItem({ button: true, className: 'w-full text-left' })} onClick={() => props.onOpen()} style={{ opacity: t.status === 'cancelled' ? 0.6 : 1 }}>
      <div class={itemMain}>
        <div class={itemTitle}>{t.name}</div>
        <div class={itemSub}>{[t.game, formatDateTime(t.startsAt), formatText(t.teamSize)].filter(Boolean).join(' · ')}</div>
        <div class={itemSub}>
          {t.teamsCount}
          {t.maxTeams ? ` из ${t.maxTeams}` : ''} {t.teamSize === 1 ? plural(t.teamsCount, 'игрок', 'игрока', 'игроков') : plural(t.teamsCount, 'команда', 'команды', 'команд')}
          {t.entryFee ? ` · взнос ${formatUZS(t.entryFee)}` : ' · без взноса'}
          {t.winnerName ? ` · 🏆 ${t.winnerName}` : ''}
        </div>
      </div>
      <div class={itemSide}>
        <Show when={t.prizeFund > 0}>
          <b class="tabular-nums">{formatUZS(t.prizeFund)}</b>
        </Show>
        <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
      </div>
    </button>
  );
}

function TeamsList(props: { t: TournamentDetail; manage: boolean; cashier: boolean; onEdit: (x: Team) => void; onFee: (x: Team) => void; onWithdraw: (x: Team) => void }) {
  const rows = createMemo(() => [...props.t.teams].sort((a, b) => (a.status === b.status ? (a.place ?? 99) - (b.place ?? 99) : a.status === 'active' ? -1 : 1)));
  return (
    <Show
      when={rows().length}
      fallback={<EmptyState icon="users" title="Участников пока нет" text={props.t.status === 'registration' ? 'Запишите первых игроков — взнос можно принять сразу.' : undefined} />}
    >
      <div class={cardList}>
        <For each={rows()}>
          {(x) => {
            const t = () => props.t;
            const owes = () => x.status === 'active' && t().entryFee > 0 && x.feePaid < t().entryFee;
            const items = (): MenuItem[] => [
              ...(props.manage && t().status !== 'cancelled' ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => props.onEdit(x) }] : []),
              ...(props.cashier && owes() && t().status !== 'cancelled' && t().status !== 'finished' ? [{ label: 'Принять взнос', icon: 'cash' as const, onClick: () => props.onFee(x) }] : []),
              ...(props.manage && t().status === 'registration' && x.status === 'active'
                ? [{ label: x.feePaid > 0 ? 'Снять и вернуть взнос' : 'Снять с турнира', icon: 'undo' as const, danger: true, onClick: () => props.onWithdraw(x) }]
                : []),
            ];
            return (
              <div {...cardItem()} style={{ opacity: x.status === 'withdrawn' ? 0.55 : 1 }}>
                <div class={itemMain}>
                  <div class={itemTitle}>
                    {x.place ? `${PLACE_MEDAL[x.place] ?? `${x.place}.`} ` : ''}
                    {x.name}
                  </div>
                  <Show when={x.players.length > 0}>
                    <div class={itemSub}>{x.players.join(', ')}</div>
                  </Show>
                  <Show when={x.customerName || x.customerPhone}>
                    <div class={itemSub}>{[x.customerName, x.customerPhone].filter(Boolean).join(' · ')}</div>
                  </Show>
                </div>
                <div class={itemSide}>
                  <Switch>
                    <Match when={x.status === 'withdrawn'}>
                      <Badge>снят</Badge>
                    </Match>
                    <Match when={t().entryFee > 0 && owes() && props.cashier && t().status === 'registration'}>
                      <Button tone="secondary" size="sm" icon="cash" onClick={() => props.onFee(x)}>
                        Взнос
                      </Button>
                    </Match>
                    <Match when={t().entryFee > 0 && owes()}>
                      <Badge tone="warning">взнос не внесён</Badge>
                    </Match>
                    <Match when={t().entryFee > 0}>
                      <Badge tone="success">взнос внесён</Badge>
                    </Match>
                  </Switch>
                </div>
                <Show when={items().length > 0}>
                  <Menu label={x.name} items={items()} />
                </Show>
              </div>
            );
          }}
        </For>
      </div>
    </Show>
  );
}

function Detail(props: { id: number; onBack: () => void; refreshRef: (fn: () => Promise<void>) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const q = createLiveQuery({ fetch: () => tournamentsApi.get(props.id), topics: ['tournaments'] });
  // «Потянуть вниз» — у страницы одна функция: она зовёт перечитывание открытого турнира
  props.refreshRef(q.refresh);
  const [sheet, setSheet] = createSignal<SheetState>(null);
  const [tab, setTab] = createSignal<'teams' | 'bracket' | null>(null);
  const manage = () => can('tournaments.manage');
  const cashier = () => can('session.close');
  const t = () => q.data()!;
  const view = () => tab() ?? (t().status === 'registration' || t().status === 'cancelled' ? 'teams' : 'bracket');
  const active = createMemo(() => (q.data()?.teams ?? []).filter((x) => x.status === 'active'));
  const next = createMemo(() => nextUp(q.data()?.matches ?? []));
  const byId = createMemo(() => teamMap(q.data()?.teams ?? []));
  const done = (r: TournamentDetail) => {
    setSheet(null);
    q.setData(r);
  };

  const withdraw = async (x: Team) => {
    const ok = await confirm({
      title: `Снять «${x.name}» с турнира?`,
      message: x.feePaid > 0 ? `Взнос ${formatUZS(x.feePaid)} вернётся наличными из кассы.` : 'Участник останется в списке зачёркнутым.',
      confirmText: 'Снять',
      danger: true,
      reason: { label: 'Причина', placeholder: 'Не пришёл', required: true },
    });
    if (!ok.ok) return;
    const r = await run(() => tournamentsApi.withdraw(t().id, x.id, { reason: ok.reason, refund: true }), { success: `${x.name}: снят` });
    if (r) done(r);
  };
  const cancel = async () => {
    const ok = await confirm({
      title: `Отменить турнир «${t().name}»?`,
      message: t().feesCollected > 0 ? `Все взносы (${formatUZS(t().feesCollected)}) вернутся наличными из кассы.` : 'Турнир останется в истории как отменённый.',
      confirmText: 'Отменить турнир',
      danger: true,
      reason: { label: 'Причина', placeholder: 'Мало участников', required: true },
    });
    if (!ok.ok) return;
    const r = await run(() => tournamentsApi.cancel(t().id, { reason: ok.reason }), { success: 'Турнир отменён' });
    if (r) done(r);
  };

  const menu = (): MenuItem[] => [
    ...(manage() && t().status !== 'finished' && t().status !== 'cancelled' ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => setSheet({ kind: 'edit' }) }] : []),
    ...(manage() && t().status !== 'finished' && t().status !== 'cancelled' ? [{ label: 'Отменить турнир', icon: 'trash' as const, danger: true, onClick: () => void cancel() }] : []),
  ];

  return (
    <Show when={q.data()} fallback={<Show when={q.error()} fallback={<Skeleton lines={6} />}>{<ErrorState message={q.error()} onRetry={q.refresh} />}</Show>}>
      <div class="flex flex-col gap-3">
        <div class="flex items-center gap-2">
          <Button tone="ghost" size="sm" icon="chevronLeft" onClick={() => props.onBack()}>
            Все турниры
          </Button>
          <span class="flex-1" />
          <Show when={menu().length > 0}>
            <Menu label={t().name} items={menu()} />
          </Show>
        </div>

        <Card class="flex flex-col gap-2 px-4 py-3">
          <div class="flex flex-wrap items-center gap-2">
            <Icon name="trophy" size={20} />
            <h2 class="m-0 min-w-0 flex-1 text-[19px] font-semibold">{t().name}</h2>
            <Badge tone={STATUS[t().status].tone}>{STATUS[t().status].label}</Badge>
          </div>
          <div class="text-[14px] text-muted-foreground">
            {[t().game, formatDateTime(t().startsAt), formatText(t().teamSize), t().entryFee ? `взнос ${formatUZS(t().entryFee)}` : 'без взноса'].filter(Boolean).join(' · ')}
          </div>
          <Show when={t().prizes}>
            <div class="text-[14px]">🎁 {t().prizes}</div>
          </Show>
          <Show when={t().rules}>
            <details class="text-[14px]">
              <summary class="cursor-pointer text-muted-foreground">Правила</summary>
              <p class="mt-1 whitespace-pre-line">{t().rules}</p>
            </details>
          </Show>
          <Show when={t().status === 'cancelled' && t().cancelReason}>
            <div class="text-[14px] text-destructive">Отменён: {t().cancelReason}</div>
          </Show>
          <Show when={t().status === 'finished' && t().winnerName}>
            <div class="mt-1 rounded-md bg-surface-2 px-3 py-2.5 text-[16px]">
              🏆 Победитель: <b>{t().winnerName}</b>
            </div>
          </Show>
        </Card>

        {/* Телефон — одна строка цифр; компьютер — карточки */}
        <Card class="grid grid-cols-3 divide-x divide-border px-1 py-2.5 min-[600px]:hidden">
          <For
            each={[
              ['Участники', `${active().length}${t().maxTeams ? `/${t().maxTeams}` : ''}`],
              ['Взносы', formatUZS(t().feesCollected)],
              ['Призы', formatUZS(t().prizesPaid)],
            ]}
          >
            {([label, value]) => (
              <div class="flex min-w-0 flex-col items-center px-1 text-center">
                <span class="text-[12px] text-muted-foreground">{label}</span>
                <b class="truncate text-[15px] tabular-nums">{value}</b>
              </div>
            )}
          </For>
        </Card>
        <div class="hidden gap-2.5 min-[600px]:grid min-[600px]:grid-cols-3">
          <KpiCard icon="users" label="Участники" value={`${active().length}${t().maxTeams ? ` из ${t().maxTeams}` : ''}`} footnote={t().teamSize === 1 ? 'игроков' : 'команд'} />
          <KpiCard icon="cash" label="Взносы" value={formatUZS(t().feesCollected)} footnote={t().entryFee ? `по ${formatUZS(t().entryFee)}` : 'без взноса'} />
          <KpiCard icon="gift" label="Призы выданы" value={formatUZS(t().prizesPaid)} footnote={t().prizeFund ? `фонд ${formatUZS(t().prizeFund)}` : 'призовой фонд не задан'} />
        </div>

        <Show when={t().rounds > 0}>
          <Segmented
            value={view()}
            onChange={(v) => setTab(v)}
            options={[
              { value: 'bracket', label: 'Сетка' },
              { value: 'teams', label: 'Участники', count: active().length },
            ]}
          />
        </Show>

        <Show
          when={view() === 'teams'}
          fallback={
            <div class="flex flex-col gap-2.5">
              <Show when={next() && t().status === 'running'}>
                <Card class="flex flex-wrap items-center gap-2 px-4 py-2.5">
                  <span class="text-[13px] text-muted-foreground">Сейчас играют</span>
                  <b class="min-w-0 flex-1 truncate">
                    {byId().get(next()!.team1Id ?? 0)?.name} — {byId().get(next()!.team2Id ?? 0)?.name}
                  </b>
                  <Show when={manage()}>
                    <Button tone="primary" size="sm" onClick={() => setSheet({ kind: 'match', match: next()! })}>
                      Внести счёт
                    </Button>
                  </Show>
                </Card>
              </Show>
              <Card class="px-4 py-3">
                <Bracket
                  matches={t().matches}
                  teams={t().teams}
                  rounds={t().rounds}
                  next={t().status === 'running' ? next() : null}
                  onOpen={manage() && (t().status === 'running' || t().status === 'finished') ? (m) => setSheet({ kind: 'match', match: m }) : undefined}
                />
              </Card>
              <Show when={t().status === 'finished' || t().prizesList.length > 0}>
                <Card class="flex flex-col gap-2 px-4 py-3">
                  <div class="flex items-center gap-2">
                    <b class="flex-1">Призы</b>
                    <Show when={manage() && cashier() && t().status !== 'cancelled'}>
                      <Button tone="secondary" size="sm" icon="gift" onClick={() => setSheet({ kind: 'prize' })}>
                        Выдать приз
                      </Button>
                    </Show>
                  </div>
                  <Show when={t().prizesList.length > 0} fallback={<div class="text-[14px] text-muted-foreground">Денежные призы ещё не выдавались.</div>}>
                    <div class={lineStack}>
                      <For each={t().prizesList}>
                        {(p) => (
                          <div {...lineRow()}>
                            <span class={lineLabel}>
                              {p.teamName}
                              <small>
                                {p.method === 'cash' ? 'наличными' : 'переводом'} · {formatDateTime(p.createdAt)}
                              </small>
                            </span>
                            <span class={lineValue}>{formatUZS(p.amount)}</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </Card>
              </Show>
            </div>
          }
        >
          <div class="flex flex-col gap-2.5">
            <Show when={t().status === 'registration' && (manage() || cashier())}>
              <div class="flex flex-wrap gap-2">
                <Show when={manage()}>
                  <Button tone="primary" icon="plus" onClick={() => setSheet({ kind: 'team', team: null })} disabled={t().maxTeams !== null && active().length >= t().maxTeams!}>
                    {t().teamSize === 1 ? 'Записать игрока' : 'Записать команду'}
                  </Button>
                </Show>
                <Show when={manage() && active().length >= 2}>
                  <Button tone="success" icon="play" onClick={() => setSheet({ kind: 'start' })}>
                    Начать турнир
                  </Button>
                </Show>
              </div>
            </Show>
            <TeamsList t={t()} manage={manage()} cashier={cashier()} onEdit={(x) => setSheet({ kind: 'team', team: x })} onFee={(x) => setSheet({ kind: 'fee', team: x })} onWithdraw={(x) => void withdraw(x)} />
          </div>
        </Show>

        <Switch>
          <Match when={sheet()?.kind === 'edit'}>
            <TournamentSheet t={t()} onClose={() => setSheet(null)} onDone={done} />
          </Match>
          <Match when={sheet()?.kind === 'team' && sheet()}>
            {(s) => <TeamSheet t={t()} team={(s() as { team: Team | null }).team} onClose={() => setSheet(null)} onDone={done} />}
          </Match>
          <Match when={sheet()?.kind === 'fee' && sheet()}>
            {(s) => <FeeSheet t={t()} team={(s() as { team: Team }).team} onClose={() => setSheet(null)} onDone={done} />}
          </Match>
          <Match when={sheet()?.kind === 'start'}>
            <StartSheet
              t={t()}
              onClose={() => setSheet(null)}
              onDone={(r) => {
                setTab('bracket');
                done(r);
              }}
            />
          </Match>
          <Match when={sheet()?.kind === 'match' && sheet()}>
            {(s) => <MatchSheet t={t()} match={(s() as { match: GameMatch }).match} onClose={() => setSheet(null)} onDone={done} />}
          </Match>
          <Match when={sheet()?.kind === 'prize'}>
            <PrizeSheet t={t()} onClose={() => setSheet(null)} onDone={done} />
          </Match>
        </Switch>
      </div>
    </Show>
  );
}

/**
 * Турниры клуба: список (идущие сверху) и турнир — участники со взносами, сетка на вылет, призы.
 * Открытый турнир — в адресе (?id=). Живые данные (тема tournaments): участник, взнос или счёт матча, внесённые
 * с другого устройства, появляются сами — сетка меняет только свою клетку.
 */
export default function TournamentsPage() {
  const { can } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const id = createMemo(() => Number(new URLSearchParams(location().search).get('id')) || null);
  const list = createLiveQuery({ source: id, fetch: () => tournamentsApi.list(), topics: ['tournaments'] });
  const [creating, setCreating] = createSignal(false);
  const open = (tid: number | null) => navigate(location().pathname + (tid ? `?id=${tid}` : ''));
  let detailRefresh: (() => Promise<void>) | null = null;
  usePageRefresh(() => (id() ? detailRefresh?.() : list.refresh()));

  return (
    <div class="flex w-full flex-col gap-3">
      <Show
        when={id()}
        keyed
        fallback={
          <>
            <Toolbar updatedAt={list.updatedAt()} onRefresh={list.refresh}>
              <Show when={can('tournaments.manage')}>
                <Button tone="primary" size="sm" icon="plus" onClick={() => setCreating(true)}>
                  Новый турнир
                </Button>
              </Show>
            </Toolbar>
            <Show when={list.error()}>
              <ErrorState message={list.error()} onRetry={list.refresh} />
            </Show>
            <Show when={!(list.loading() && !list.data())} fallback={<Skeleton lines={4} />}>
              <Show
                when={(list.data() ?? []).length > 0}
                fallback={<EmptyState icon="trophy" title="Турниров ещё не было" text="Турнир по FIFA, Tekken или Dota 2: запись игроков со взносом, сетка на вылет, счёт матчей и призы — всё здесь." />}
              >
                <div class={cn(cardList, cardListCols)}>
                  <For each={list.data() ?? []}>{(t) => <TournamentRow t={t} onOpen={() => open(t.id)} />}</For>
                </div>
              </Show>
            </Show>
          </>
        }
      >
        {(tid) => <Detail id={tid} onBack={() => open(null)} refreshRef={(fn) => (detailRefresh = fn)} />}
      </Show>
      <Show when={creating()}>
        <TournamentSheet
          t={null}
          onClose={() => setCreating(false)}
          onDone={(r) => {
            setCreating(false);
            open(r.id);
          }}
        />
      </Show>
    </div>
  );
}
