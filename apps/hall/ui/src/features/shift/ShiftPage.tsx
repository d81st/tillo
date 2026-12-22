import { useCallback, useEffect, useState } from 'react';
import { get, post } from '../../shared/api';
import { clock, dayClock, signed, sum, toInt } from '../../shared/format';
import { useHall, useRights } from '../../shared/hall';
import type { SessionView, ShiftReport, ShiftView } from '../../shared/types';
import { SessionList } from '../history/SessionList';
import { ReportSheet } from './ReportSheet';
import { Button, Card, cn, Confirm, Empty, Field, Input, Line, MoneyInput, Note, useAction, useToast } from '../../shared/ui';

/** Смена кассы: открыть, следить за деньгами, сдать с пересчётом наличных */

export function ShiftPage() {
  const { data } = useHall();
  const shift = data?.shift ?? null;
  const [past, setPast] = useState<ShiftView[]>([]);
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const toast = useToast();
  const [report, setReport] = useState<ShiftReport | null>(null);
  const showReport = (id: number) => void get<ShiftReport>(`/shifts/${id}/report`).then(setReport).catch(toast.error);

  const load = useCallback(async () => {
    const [shifts, list] = await Promise.all([get<ShiftView[]>('/shifts'), get<SessionView[]>('/sessions?shift=current')]);
    setPast(shifts.filter((s) => s.status === 'closed'));
    setSessions(list);
  }, []);

  // Список обновляется, когда меняются деньги смены или сама смена
  const running = (data?.pcs ?? []).filter((p) => p.session).length;
  const stamp = shift ? `${shift.id}:${shift.cash.net}:${shift.card.net}:${shift.sessionsStarted}:${running}` : 'none';
  useEffect(() => {
    void load().catch(() => {});
  }, [load, stamp]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      <div className="space-y-4">
        {shift ? <OpenShift shift={shift} onReport={showReport} /> : <StartShift last={past[0] ?? null} />}
        {shift && <ShiftSessions sessions={sessions} />}
      </div>
      <PastShifts shifts={past} onReport={showReport} />
      {report && <ReportSheet report={report} onClose={() => setReport(null)} />}
    </div>
  );
}

function StartShift({ last }: { last: ShiftView | null }) {
  const { refresh, me } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [cash, setCash] = useState('');

  const open = () =>
    run(async () => {
      await post('/shift/open', { cashStart: toInt(cash) });
      toast.ok('Смена открыта');
      await refresh();
    });

  return (
    <Card title="Смена закрыта">
      <div className="space-y-4 p-4">
        <p className="text-sm text-muted">Пересчитайте наличные в кассе и откройте смену. Продажи и возвраты запишутся на неё, а при сдаче касса покажет, сколько наличных должно быть.</p>
        <Field label="Наличные в кассе на начало" hint={last?.cashCounted != null ? `Прошлую смену сдали с ${sum(last.cashCounted)} в кассе` : 'Пусто — значит, ноль'}>
          <MoneyInput value={cash} onChange={setCash} placeholder="0" />
        </Field>
        <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={() => void open()}>
          Открыть смену — {me.name}
        </Button>
      </div>
    </Card>
  );
}

function MoneyBlock({ title, line, tone }: { title: string; line: ShiftView['cash']; tone: string }) {
  return (
    <div className="rounded-[12px] border border-border bg-surface-2 px-4 py-3">
      <div className="text-[13px] font-semibold text-muted">{title}</div>
      <div className={cn('num mt-0.5 text-2xl leading-tight font-bold', tone)}>{sum(line.net)}</div>
      <div className="mt-1 text-[12px] text-muted">
        продажи <span className="num text-foreground">{sum(line.sales)}</span>
        {line.refunds > 0 && (
          <>
            {' · '}возвраты <span className="num text-out">{sum(line.refunds)}</span>
          </>
        )}
      </div>
    </div>
  );
}

function OpenShift({ shift, onReport }: { shift: ShiftView; onReport: (id: number) => void }) {
  const { data, refresh } = useHall();
  const rights = useRights();
  const toast = useToast();
  const { busy, run } = useAction();
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const running = (data?.pcs ?? []).filter((p) => p.session).length;
  const diff = counted === '' || shift.moneyHidden ? null : toInt(counted) - shift.cashExpected;

  const close = () =>
    run(async () => {
      const done = await post<ShiftView>('/shift/close', { cashCounted: toInt(counted), note });
      setConfirm(false);
      setCounted('');
      setNote('');
      toast.ok(done.moneyHidden ? 'Смена сдана' : done.discrepancy ? `Смена сдана, расхождение ${signed(done.discrepancy)} сум` : 'Смена сдана, касса сошлась');
      await refresh();
      // Сдали — сразу Z-отчёт на печать (без права на выручку его не показываем)
      if (!done.moneyHidden) onReport(done.id);
    });

  return (
    <>
      <Card title={`Смена открыта · ${shift.openedBy}`} action={<span className="text-[13px] text-muted">с {dayClock(shift.openedAt)}</span>}>
        <div className="space-y-3 p-4">
          {shift.moneyHidden && <Note>Выручка смены скрыта: при сдаче пересчитайте наличные в кассе и введите, сколько их, — расхождение увидит администратор.</Note>}
          {!shift.moneyHidden && (
          <div className="grid gap-3 sm:grid-cols-2">
            <MoneyBlock title="Наличными" line={shift.cash} tone="text-in" />
            <MoneyBlock title="Картой" line={shift.card} tone="text-card" />
          </div>
          )}
          {!shift.moneyHidden && (
          <div className="rounded-[12px] border border-border px-4 py-2">
            <Line label="Наличные на начало" value={sum(shift.cashStart)} />
            <Line label="Запущено сессий" value={shift.sessionsStarted} />
            {shift.bar && shift.bar.count > 0 && <Line label={`Бар: чеков ${shift.bar.count}`} value={sum(shift.bar.total)} />}
            <Line label="Выручка смены" value={sum(shift.cash.net + shift.card.net + shift.other.net)} />
            {(shift.topups > 0 || shift.payouts > 0 || shift.fromBalance > 0) && (
              <>
                <Line label="из неё — на баланс гостей" value={sum(shift.topups)} tone="muted" />
                {shift.payouts > 0 && <Line label="выдано остатков с баланса" value={sum(shift.payouts)} tone="muted" />}
                <Line label="оплачено с баланса (время и бар)" value={sum(shift.fromBalance)} tone="muted" />
                {shift.bonuses > 0 && <Line label="начислено бонусов (не деньги)" value={sum(shift.bonuses)} tone="muted" />}
              </>
            )}
            {shift.collected > 0 && <Line label="Забрали из кассы" value={`−${sum(shift.collected)}`} />}
            <Line label="В кассе должно быть" value={sum(shift.cashExpected)} strong />
          </div>
          )}
          {!shift.moneyHidden && (
            <Button className="w-full" onClick={() => onReport(shift.id)}>
              X-отчёт — посмотреть и напечатать
            </Button>
          )}
          {shift.moneyHidden && (
            <div className="rounded-[12px] border border-border px-4 py-2">
              <Line label="Наличные на начало" value={sum(shift.cashStart)} />
              <Line label="Запущено сессий" value={shift.sessionsStarted} />
            </div>
          )}
        </div>
      </Card>

      {rights.collect && <CollectCash shift={shift} />}

      <Card title="Сдать смену">
        <div className="space-y-4 p-4">
          <Field label="Пересчитано наличных" hint="Посчитайте деньги в кассе и введите, сколько есть на самом деле">
            <MoneyInput value={counted} onChange={setCounted} placeholder="0" />
          </Field>
          {diff !== null && (diff === 0 ? <Note tone="in">Касса сходится.</Note> : <Note tone={diff < 0 ? 'out' : 'warn'}>{diff < 0 ? `Не хватает ${sum(-diff)}` : `Лишние ${sum(diff)}`} — запишется в отчёт смены как расхождение.</Note>)}
          <Field label="Заметка" hint="Необязательно: почему расхождение, что передать следующей смене">
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
          {running > 0 && <Note>В зале идёт сессий: {running}. Они не прервутся; доплаты и возвраты по ним попадут в следующую смену.</Note>}
          <Button variant="primary" size="lg" className="w-full" disabled={counted === ''} onClick={() => setConfirm(true)}>
            Сдать смену
          </Button>
        </div>
      </Card>

      {confirm && (
        <Confirm
          title="Сдать смену?"
          text={
            <>
              {shift.moneyHidden ? <>Пересчитано {sum(toInt(counted))}.</> : <>В кассе должно быть {sum(shift.cashExpected)}, пересчитано {sum(toInt(counted))}
              {diff ? `, расхождение ${signed(diff)} сум` : ''}.</>} После сдачи продавать время нельзя, пока не откроется новая смена.
            </>
          }
          confirmLabel="Сдать"
          busy={busy}
          onConfirm={() => void close()}
          onCancel={() => setConfirm(false)}
        />
      )}
    </>
  );
}

/** Инкассация: забрать наличные посреди смены. Выручка не меняется — меньше становится только то, что должно лежать в кассе */
function CollectCash({ shift }: { shift: ShiftView }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const left = shift.cashExpected - toInt(amount);
  const tooMuch = !shift.moneyHidden && left < 0;

  const collect = () =>
    run(async () => {
      await post<ShiftView>('/shift/collect', { amount: toInt(amount), note });
      toast.ok(`Из кассы забрали ${sum(toInt(amount))}`);
      setOpen(false);
      setAmount('');
      setNote('');
      await refresh();
    });

  return (
    <Card title="Забрать из кассы" action={!open && <Button onClick={() => setOpen(true)}>Забрать наличные</Button>}>
      <div className="space-y-4 p-4">
        {!open && shift.collections.length === 0 && <p className="text-sm text-muted">Инкассация посреди смены: передать деньги владельцу или в банк. Выручка смены не меняется.</p>}
        {shift.collections.length > 0 && (
          <ul className="space-y-1">
            {shift.collections.map((c) => (
              <li key={c.at} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-muted">
                  {clock(c.at)} · {c.operator}
                  {c.note && ` · ${c.note}`}
                </span>
                <span className="num shrink-0 font-bold">{sum(c.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        {open && (
          <>
            <Field label="Сколько забираете">
              <MoneyInput value={amount} onChange={setAmount} placeholder="0" autoFocus />
            </Field>
            <Field label="Заметка" hint="Необязательно: кому или зачем">
              <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
            </Field>
            {!shift.moneyHidden && toInt(amount) > 0 && <Note tone={tooMuch ? 'out' : undefined}>{tooMuch ? `В кассе должно быть ${sum(shift.cashExpected)} — столько забрать нельзя.` : `В кассе останется ${sum(left)}.`}</Note>}
            <div className="grid grid-cols-[1fr_2fr] gap-2">
              <Button onClick={() => setOpen(false)}>Отмена</Button>
              <Button variant="primary" busy={busy} disabled={toInt(amount) <= 0 || tooMuch} onClick={() => void collect()}>
                Забрать{toInt(amount) > 0 && ` ${sum(toInt(amount))}`}
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function ShiftSessions({ sessions }: { sessions: SessionView[] }) {
  return (
    <Card title="Завершённые за смену" action={<span className="num text-[13px] text-muted">{sessions.length}</span>}>
      {sessions.length === 0 ? (
        <Empty title="Пока пусто" text="Здесь появятся сессии, завершённые в эту смену." />
      ) : (
        <SessionList sessions={sessions} />
      )}
    </Card>
  );
}

function PastShifts({ shifts, onReport }: { shifts: ShiftView[]; onReport: (id: number) => void }) {
  return (
    <Card title="Прошлые смены" className="self-start">
      {shifts.length === 0 ? (
        <Empty title="Смен ещё не было" />
      ) : (
        <ul className="divide-y divide-border">
          {shifts.map((s) => (
            <li key={s.id} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <div className="text-sm font-bold">
                  {dayClock(s.openedAt)} — {s.closedAt ? clock(s.closedAt) : '…'}
                </div>
                {!s.moneyHidden && (
                  <div className="flex shrink-0 items-baseline gap-3">
                    <button type="button" className="text-[12px] font-semibold text-accent hover:underline" onClick={() => onReport(s.id)}>
                      Z-отчёт
                    </button>
                    <span className="num text-sm font-bold">{sum(s.cash.net + s.card.net + s.other.net)}</span>
                  </div>
                )}
              </div>
              <div className="mt-0.5 text-[12px] text-muted">
                {s.openedBy}
                {s.closedBy && s.closedBy !== s.openedBy && ` → ${s.closedBy}`} · сессий {s.sessionsStarted}
                {!s.moneyHidden && ` · наличными ${sum(s.cash.net)} · картой ${sum(s.card.net)}${s.collected > 0 ? ` · забрали ${sum(s.collected)}` : ''}`}
              </div>
              <div className="mt-1 text-[12px]">
                {s.moneyHidden ? null : s.discrepancy ? <span className={cn('font-semibold', s.discrepancy < 0 ? 'text-out' : 'text-warn')}>Расхождение {signed(s.discrepancy)} сум</span> : <span className="text-in">Касса сошлась</span>}
                {s.note && <span className="text-muted">{s.moneyHidden ? s.note : ` · ${s.note}`}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
