import { cn } from '@/lib/utils';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth';
import { formatDateTime, formatUZS, plural } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, EmptyState, ErrorState, Menu, Segmented, Skeleton, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSide, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, useAction, useConfirm } from '../../../shared/ui';
import { Card } from '@/components/ui/card';
import { KpiCard } from '../../../core/reports';
import Bracket from './components/Bracket';
import MatchSheet from './components/MatchSheet';
import { FeeSheet, PrizeSheet, StartSheet, TeamSheet, TournamentSheet } from './components/TournamentSheets';
import { PLACE_MEDAL, STATUS, formatText, nextUp, teamMap } from './tournaments.model';
import type { Match, Team, Tournament, TournamentDetail } from './tournaments.types';
import * as tournamentsApi from './tournaments.api';

type SheetState =
  | { kind: 'edit' }
  | { kind: 'team'; team: Team | null }
  | { kind: 'fee'; team: Team }
  | { kind: 'start' }
  | { kind: 'match'; match: Match }
  | { kind: 'prize' }
  | null;

function TournamentRow({ t, onOpen }: { t: Tournament; onOpen: () => void }) {
  const st = STATUS[t.status];
  return (
    <button type="button" {...cardItem({ button: true, className: 'w-full text-left' })} onClick={onOpen} style={{ opacity: t.status === 'cancelled' ? 0.6 : 1 }}>
      <div className={itemMain}>
        <div className={itemTitle}>{t.name}</div>
        <div className={itemSub}>
          {[t.game, formatDateTime(t.startsAt), formatText(t.teamSize)].filter(Boolean).join(' · ')}
        </div>
        <div className={itemSub}>
          {t.teamsCount}
          {t.maxTeams ? ` из ${t.maxTeams}` : ''} {t.teamSize === 1 ? plural(t.teamsCount, 'игрок', 'игрока', 'игроков') : plural(t.teamsCount, 'команда', 'команды', 'команд')}
          {t.entryFee ? ` · взнос ${formatUZS(t.entryFee)}` : ' · без взноса'}
          {t.winnerName ? ` · 🏆 ${t.winnerName}` : ''}
        </div>
      </div>
      <div className={itemSide}>
        {t.prizeFund > 0 && <b className="tabular-nums">{formatUZS(t.prizeFund)}</b>}
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
    </button>
  );
}

function TeamsList({ t, manage, cashier, onEdit, onFee, onWithdraw }: { t: TournamentDetail; manage: boolean; cashier: boolean; onEdit: (x: Team) => void; onFee: (x: Team) => void; onWithdraw: (x: Team) => void }) {
  const rows = [...t.teams].sort((a, b) => (a.status === b.status ? (a.place ?? 99) - (b.place ?? 99) : a.status === 'active' ? -1 : 1));
  if (!rows.length) return <EmptyState icon="users" title="Участников пока нет" text={t.status === 'registration' ? 'Запишите первых игроков — взнос можно принять сразу.' : undefined} />;
  return (
    <div className={cardList}>
      {rows.map((x) => {
        const owes = x.status === 'active' && t.entryFee > 0 && x.feePaid < t.entryFee;
        const items = [
          ...(manage && t.status !== 'cancelled' ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => onEdit(x) }] : []),
          ...(cashier && owes && t.status !== 'cancelled' && t.status !== 'finished' ? [{ label: 'Принять взнос', icon: 'cash' as const, onClick: () => onFee(x) }] : []),
          ...(manage && t.status === 'registration' && x.status === 'active' ? [{ label: x.feePaid > 0 ? 'Снять и вернуть взнос' : 'Снять с турнира', icon: 'undo' as const, danger: true, onClick: () => onWithdraw(x) }] : []),
        ];
        return (
          <div key={x.id} {...cardItem()} style={{ opacity: x.status === 'withdrawn' ? 0.55 : 1 }}>
            <div className={itemMain}>
              <div className={itemTitle}>
                {x.place ? `${PLACE_MEDAL[x.place] ?? `${x.place}.`} ` : ''}
                {x.name}
              </div>
              {x.players.length > 0 && <div className={itemSub}>{x.players.join(', ')}</div>}
              {(x.customerName || x.customerPhone) && <div className={itemSub}>{[x.customerName, x.customerPhone].filter(Boolean).join(' · ')}</div>}
            </div>
            <div className={itemSide}>
              {x.status === 'withdrawn' ? (
                <Badge>снят</Badge>
              ) : t.entryFee > 0 ? (
                owes ? (
                  cashier && t.status === 'registration' ? (
                    <Button tone="secondary" size="sm" icon="cash" onClick={() => onFee(x)}>
                      Взнос
                    </Button>
                  ) : (
                    <Badge tone="warning">взнос не внесён</Badge>
                  )
                ) : (
                  <Badge tone="success">взнос внесён</Badge>
                )
              ) : null}
            </div>
            {items.length > 0 && <Menu label={x.name} items={items} />}
          </div>
        );
      })}
    </div>
  );
}

function Detail({ id, onBack }: { id: number; onBack: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const q = usePolling(() => tournamentsApi.get(id), 30_000, [id]);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [tab, setTab] = useState<'teams' | 'bracket' | null>(null);
  const manage = can('tournaments.manage');
  const cashier = can('session.close');
  const t = q.data;
  if (q.error && !t) return <ErrorState message={q.error} onRetry={q.refresh} />;
  if (!t) return <Skeleton lines={6} />;
  const view = tab ?? (t.status === 'registration' || t.status === 'cancelled' ? 'teams' : 'bracket');
  const active = t.teams.filter((x) => x.status === 'active');
  const next = nextUp(t.matches);
  const byId = teamMap(t.teams);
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
    const r = await run(() => tournamentsApi.withdraw(t.id, x.id, { reason: ok.reason, refund: true }), { success: `${x.name}: снят` });
    if (r) done(r);
  };
  const cancel = async () => {
    const ok = await confirm({
      title: `Отменить турнир «${t.name}»?`,
      message: t.feesCollected > 0 ? `Все взносы (${formatUZS(t.feesCollected)}) вернутся наличными из кассы.` : 'Турнир останется в истории как отменённый.',
      confirmText: 'Отменить турнир',
      danger: true,
      reason: { label: 'Причина', placeholder: 'Мало участников', required: true },
    });
    if (!ok.ok) return;
    const r = await run(() => tournamentsApi.cancel(t.id, { reason: ok.reason }), { success: 'Турнир отменён' });
    if (r) done(r);
  };

  const menu = [
    ...(manage && t.status !== 'finished' && t.status !== 'cancelled' ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => setSheet({ kind: 'edit' }) }] : []),
    ...(manage && t.status !== 'finished' && t.status !== 'cancelled' ? [{ label: 'Отменить турнир', icon: 'trash' as const, danger: true, onClick: cancel }] : []),
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Button tone="ghost" size="sm" icon="chevronLeft" onClick={onBack}>
          Все турниры
        </Button>
        <span className="flex-1" />
        {menu.length > 0 && <Menu label={t.name} items={menu} />}
      </div>

      <Card className="flex flex-col gap-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Icon name="trophy" size={20} />
          <h2 className="m-0 min-w-0 flex-1 text-[19px] font-semibold">{t.name}</h2>
          <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
        </div>
        <div className="text-[14px] text-muted-foreground">{[t.game, formatDateTime(t.startsAt), formatText(t.teamSize), t.entryFee ? `взнос ${formatUZS(t.entryFee)}` : 'без взноса'].filter(Boolean).join(' · ')}</div>
        {t.prizes && <div className="text-[14px]">🎁 {t.prizes}</div>}
        {t.rules && (
          <details className="text-[14px]">
            <summary className="cursor-pointer text-muted-foreground">Правила</summary>
            <p className="mt-1 whitespace-pre-line">{t.rules}</p>
          </details>
        )}
        {t.status === 'cancelled' && t.cancelReason && <div className="text-[14px] text-destructive">Отменён: {t.cancelReason}</div>}
        {t.status === 'finished' && t.winnerName && (
          <div className="mt-1 rounded-md bg-surface-2 px-3 py-2.5 text-[16px]">
            🏆 Победитель: <b>{t.winnerName}</b>
          </div>
        )}
      </Card>

      {/* Телефон — одна строка цифр; компьютер — карточки */}
      <Card className="grid grid-cols-3 divide-x divide-border px-1 py-2.5 min-[600px]:hidden">
        {[
          ['Участники', `${active.length}${t.maxTeams ? `/${t.maxTeams}` : ''}`],
          ['Взносы', formatUZS(t.feesCollected)],
          ['Призы', formatUZS(t.prizesPaid)],
        ].map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col items-center px-1 text-center">
            <span className="text-[12px] text-muted-foreground">{label}</span>
            <b className="truncate text-[15px] tabular-nums">{value}</b>
          </div>
        ))}
      </Card>
      <div className="hidden gap-2.5 min-[600px]:grid min-[600px]:grid-cols-3">
        <KpiCard icon="users" label="Участники" value={`${active.length}${t.maxTeams ? ` из ${t.maxTeams}` : ''}`} footnote={t.teamSize === 1 ? 'игроков' : 'команд'} />
        <KpiCard icon="cash" label="Взносы" value={formatUZS(t.feesCollected)} footnote={t.entryFee ? `по ${formatUZS(t.entryFee)}` : 'без взноса'} />
        <KpiCard icon="gift" label="Призы выданы" value={formatUZS(t.prizesPaid)} footnote={t.prizeFund ? `фонд ${formatUZS(t.prizeFund)}` : 'призовой фонд не задан'} />
      </div>

      {t.rounds > 0 && (
        <Segmented
          value={view}
          onChange={(v) => setTab(v)}
          options={[
            { value: 'bracket', label: 'Сетка' },
            { value: 'teams', label: 'Участники', count: active.length },
          ]}
        />
      )}

      {view === 'teams' ? (
        <div className="flex flex-col gap-2.5">
          {t.status === 'registration' && (manage || cashier) && (
            <div className="flex flex-wrap gap-2">
              {manage && (
                <Button tone="primary" icon="plus" onClick={() => setSheet({ kind: 'team', team: null })} disabled={t.maxTeams !== null && active.length >= t.maxTeams}>
                  {t.teamSize === 1 ? 'Записать игрока' : 'Записать команду'}
                </Button>
              )}
              {manage && active.length >= 2 && (
                <Button tone="success" icon="play" onClick={() => setSheet({ kind: 'start' })}>
                  Начать турнир
                </Button>
              )}
            </div>
          )}
          <TeamsList t={t} manage={manage} cashier={cashier} onEdit={(x) => setSheet({ kind: 'team', team: x })} onFee={(x) => setSheet({ kind: 'fee', team: x })} onWithdraw={withdraw} />
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {next && t.status === 'running' && (
            <Card className="flex flex-wrap items-center gap-2 px-4 py-2.5">
              <span className="text-[13px] text-muted-foreground">Сейчас играют</span>
              <b className="min-w-0 flex-1 truncate">
                {byId.get(next.team1Id ?? 0)?.name} — {byId.get(next.team2Id ?? 0)?.name}
              </b>
              {manage && (
                <Button tone="primary" size="sm" onClick={() => setSheet({ kind: 'match', match: next })}>
                  Внести счёт
                </Button>
              )}
            </Card>
          )}
          <Card className="px-4 py-3">
            <Bracket matches={t.matches} teams={t.teams} rounds={t.rounds} next={t.status === 'running' ? next : null} onOpen={manage && (t.status === 'running' || t.status === 'finished') ? (m) => setSheet({ kind: 'match', match: m }) : undefined} />
          </Card>
          {(t.status === 'finished' || t.prizesList.length > 0) && (
            <Card className="flex flex-col gap-2 px-4 py-3">
              <div className="flex items-center gap-2">
                <b className="flex-1">Призы</b>
                {manage && cashier && t.status !== 'cancelled' && (
                  <Button tone="secondary" size="sm" icon="gift" onClick={() => setSheet({ kind: 'prize' })}>
                    Выдать приз
                  </Button>
                )}
              </div>
              {t.prizesList.length === 0 ? (
                <div className="text-[14px] text-muted-foreground">Денежные призы ещё не выдавались.</div>
              ) : (
                <div className={lineStack}>
                  {t.prizesList.map((p) => (
                    <div {...lineRow()} key={p.id}>
                      <span className={lineLabel}>
                        {p.teamName}
                        <small>{p.method === 'cash' ? 'наличными' : 'переводом'} · {formatDateTime(p.createdAt)}</small>
                      </span>
                      <span className={lineValue}>{formatUZS(p.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {sheet?.kind === 'edit' && <TournamentSheet t={t} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === 'team' && <TeamSheet t={t} team={sheet.team} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === 'fee' && <FeeSheet t={t} team={sheet.team} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === 'start' && <StartSheet t={t} onClose={() => setSheet(null)} onDone={(r) => { setTab('bracket'); done(r); }} />}
      {sheet?.kind === 'match' && <MatchSheet t={t} match={sheet.match} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === 'prize' && <PrizeSheet t={t} onClose={() => setSheet(null)} onDone={done} />}
    </div>
  );
}

/**
 * Турниры клуба: список (идущие сверху) и турнир — участники со взносами, сетка на вылет, призы.
 * Открытый турнир — в адресе (?id=), чтобы обновление страницы не сбрасывало экран.
 */
export default function TournamentsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const id = Number(params.get('id')) || null;
  const list = usePolling(() => tournamentsApi.list(), 0, [id]);
  const [creating, setCreating] = useState(false);
  const open = (tid: number | null) => setParams(tid ? { id: String(tid) } : {}, { replace: false });

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3">
      {id ? (
        <Detail id={id} onBack={() => open(null)} />
      ) : (
        <>
          <Toolbar updatedAt={list.updatedAt} onRefresh={list.refresh}>
            {can('tournaments.manage') && (
              <Button tone="primary" size="sm" icon="plus" onClick={() => setCreating(true)}>
                Новый турнир
              </Button>
            )}
          </Toolbar>
          {list.error && <ErrorState message={list.error} onRetry={list.refresh} />}
          {list.loading && !list.data ? (
            <Skeleton lines={4} />
          ) : (list.data ?? []).length === 0 ? (
            <EmptyState icon="trophy" title="Турниров ещё не было" text="Турнир по FIFA, Tekken или Dota 2: запись игроков со взносом, сетка на вылет, счёт матчей и призы — всё здесь." />
          ) : (
            <div className={cn(cardList, cardListCols)}>
              {(list.data ?? []).map((t) => (
                <TournamentRow key={t.id} t={t} onOpen={() => open(t.id)} />
              ))}
            </div>
          )}
        </>
      )}
      {creating && (
        <TournamentSheet
          t={null}
          onClose={() => setCreating(false)}
          onDone={(r) => {
            setCreating(false);
            open(r.id);
          }}
        />
      )}
    </div>
  );
}
