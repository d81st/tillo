import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { get, post } from '../../shared/api';
import { clock, dayClock, signed, sum, toInt } from '../../shared/format';
import { useHall, useRights } from '../../shared/hall';
import type { SessionView, ShiftReport, ShiftView } from '../../shared/types';
import { Button, Card, cn, Confirm, Empty, Field, Input, Line, MoneyInput, Note, useAction, useToast } from '../../shared/ui';
import { SessionList } from '../history/SessionList';
import { ReportSheet } from './ReportSheet';

/** Смена кассы: открыть, следить за деньгами, сдать с пересчётом наличных */

export function ShiftPage() {
  const { data } = useHall();
  const shift = () => data()?.shift ?? null;
  const [past, setPast] = createSignal<ShiftView[]>([]);
  const [sessions, setSessions] = createSignal<SessionView[]>([]);
  const toast = useToast();
  const [report, setReport] = createSignal<ShiftReport | null>(null);
  const showReport = (id: number) => void get<ShiftReport>(`/shifts/${id}/report`).then(setReport).catch(toast.error);

  const load = async () => {
    const [shifts, list] = await Promise.all([get<ShiftView[]>('/shifts'), get<SessionView[]>('/sessions?shift=current')]);
    setPast(shifts.filter((s) => s.status === 'closed'));
    setSessions(list);
  };

  // Список обновляется, когда меняются деньги смены или сама смена
  const running = () => (data()?.pcs ?? []).filter((p) => p.session).length;
  const stamp = () => {
    const s = shift();
    return s ? `${s.id}:${s.cash.net}:${s.card.net}:${s.sessionsStarted}:${running()}` : 'none';
  };
  createEffect(on(stamp, () => void load().catch(() => {})));

  return (
    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      <div class="space-y-4">
        <Show when={shift()} fallback={<StartShift last={past()[0] ?? null} />}>
          {(s) => (
            <>
              <OpenShift shift={s()} onReport={showReport} />
              <ShiftSessions sessions={sessions()} />
            </>
          )}
        </Show>
      </div>
      <PastShifts shifts={past()} onReport={showReport} />
      <Show when={report()}>{(r) => <ReportSheet report={r()} onClose={() => setReport(null)} />}</Show>
    </div>
  );
}

function StartShift(props: { last: ShiftView | null }) {
  const { refresh, me } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [cash, setCash] = createSignal('');

  const open = () =>
    run(async () => {
      await post('/shift/open', { cashStart: toInt(cash()) });
      toast.ok('Смена открыта');
      await refresh();
    });

  return (
    <Card title="Смена закрыта">
      <div class="space-y-4 p-4">
        <p class="text-sm text-muted">Пересчитайте наличные в кассе и откройте смену. Продажи и возвраты запишутся на неё, а при сдаче касса покажет, сколько наличных должно быть.</p>
        <Field label="Наличные в кассе на начало" hint={props.last?.cashCounted != null ? `Прошлую смену сдали с ${sum(props.last.cashCounted)} в кассе` : 'Пусто — значит, ноль'}>
          <MoneyInput value={cash()} onChange={setCash} placeholder="0" />
        </Field>
        <Button variant="primary" size="lg" class="w-full" busy={busy()} onClick={() => void open()}>
          Открыть смену — {me.name}
        </Button>
      </div>
    </Card>
  );
}

function MoneyBlock(props: { title: string; line: ShiftView['cash']; tone: string }) {
  return (
    <div class="rounded-[12px] border border-border bg-surface-2 px-4 py-3">
      <div class="text-[13px] font-semibold text-muted">{props.title}</div>
      <div class={cn('num mt-0.5 text-2xl leading-tight font-bold', props.tone)}>{sum(props.line.net)}</div>
      <div class="mt-1 text-[12px] text-muted">
        продажи <span class="num text-foreground">{sum(props.line.sales)}</span>
        <Show when={props.line.refunds > 0}>
          {' · '}возвраты <span class="num text-out">{sum(props.line.refunds)}</span>
        </Show>
      </div>
    </div>
  );
}

function OpenShift(props: { shift: ShiftView; onReport: (id: number) => void }) {
  const { data, refresh } = useHall();
  const rights = useRights();
  const toast = useToast();
  const { busy, run } = useAction();
  const [counted, setCounted] = createSignal('');
  const [note, setNote] = createSignal('');
  const [confirm, setConfirm] = createSignal(false);
  const sh = () => props.shift;
  // Сдача смены убирает этот блок с экрана, а отчёт нужен после неё — обработчик берём заранее
  const onReport = props.onReport;
  const running = () => (data()?.pcs ?? []).filter((p) => p.session).length;
  const diff = () => (counted() === '' || sh().moneyHidden ? null : toInt(counted()) - sh().cashExpected);

  const close = () =>
    run(async () => {
      const done = await post<ShiftView>('/shift/close', { cashCounted: toInt(counted()), note: note() });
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
      <Card title={`Смена открыта · ${sh().openedBy}`} action={<span class="text-[13px] text-muted">с {dayClock(sh().openedAt)}</span>}>
        <div class="space-y-3 p-4">
          <Show
            when={!sh().moneyHidden}
            fallback={
              <>
                <Note>Выручка смены скрыта: при сдаче пересчитайте наличные в кассе и введите, сколько их, — расхождение увидит администратор.</Note>
                <div class="rounded-[12px] border border-border px-4 py-2">
                  <Line label="Наличные на начало" value={sum(sh().cashStart)} />
                  <Line label="Запущено сессий" value={sh().sessionsStarted} />
                </div>
              </>
            }
          >
            <div class="grid gap-3 sm:grid-cols-2">
              <MoneyBlock title="Наличными" line={sh().cash} tone="text-in" />
              <MoneyBlock title="Картой" line={sh().card} tone="text-card" />
            </div>
            <div class="rounded-[12px] border border-border px-4 py-2">
              <Line label="Наличные на начало" value={sum(sh().cashStart)} />
              <Line label="Запущено сессий" value={sh().sessionsStarted} />
              <Show when={sh().bar && sh().bar!.count > 0}>
                <Line label={`Бар: чеков ${sh().bar!.count}`} value={sum(sh().bar!.total)} />
              </Show>
              <Line label="Выручка смены" value={sum(sh().cash.net + sh().card.net + sh().other.net)} />
              <Show when={sh().topups > 0 || sh().payouts > 0 || sh().fromBalance > 0}>
                <Line label="из неё — на баланс гостей" value={sum(sh().topups)} tone="muted" />
                <Show when={sh().payouts > 0}>
                  <Line label="выдано остатков с баланса" value={sum(sh().payouts)} tone="muted" />
                </Show>
                <Line label="оплачено с баланса (время и бар)" value={sum(sh().fromBalance)} tone="muted" />
                <Show when={sh().bonuses > 0}>
                  <Line label="начислено бонусов (не деньги)" value={sum(sh().bonuses)} tone="muted" />
                </Show>
              </Show>
              <Show when={sh().collected > 0}>
                <Line label="Забрали из кассы" value={`−${sum(sh().collected)}`} />
              </Show>
              <Line label="В кассе должно быть" value={sum(sh().cashExpected)} strong />
            </div>
            <Button class="w-full" onClick={() => props.onReport(sh().id)}>
              X-отчёт — посмотреть и напечатать
            </Button>
          </Show>
        </div>
      </Card>

      <Show when={rights().collect}>
        <CollectCash shift={sh()} />
      </Show>

      <Card title="Сдать смену">
        <div class="space-y-4 p-4">
          <Field label="Пересчитано наличных" hint="Посчитайте деньги в кассе и введите, сколько есть на самом деле">
            <MoneyInput value={counted()} onChange={setCounted} placeholder="0" />
          </Field>
          <Show when={diff() !== null}>
            <Show when={diff() !== 0} fallback={<Note tone="in">Касса сходится.</Note>}>
              <Note tone={diff()! < 0 ? 'out' : 'warn'}>{diff()! < 0 ? `Не хватает ${sum(-diff()!)}` : `Лишние ${sum(diff()!)}`} — запишется в отчёт смены как расхождение.</Note>
            </Show>
          </Show>
          <Field label="Заметка" hint="Необязательно: почему расхождение, что передать следующей смене">
            <Input value={note()} onValue={setNote} maxLength={300} />
          </Field>
          <Show when={running() > 0}>
            <Note>В зале идёт сессий: {running()}. Они не прервутся; доплаты и возвраты по ним попадут в следующую смену.</Note>
          </Show>
          <Button variant="primary" size="lg" class="w-full" disabled={counted() === ''} onClick={() => setConfirm(true)}>
            Сдать смену
          </Button>
        </div>
      </Card>

      <Show when={confirm()}>
        <Confirm
          title="Сдать смену?"
          text={
            <>
              {sh().moneyHidden ? (
                <>Пересчитано {sum(toInt(counted()))}.</>
              ) : (
                <>
                  В кассе должно быть {sum(sh().cashExpected)}, пересчитано {sum(toInt(counted()))}
                  {diff() ? `, расхождение ${signed(diff()!)} сум` : ''}.
                </>
              )}{' '}
              После сдачи продавать время нельзя, пока не откроется новая смена.
            </>
          }
          confirmLabel="Сдать"
          busy={busy()}
          onConfirm={() => void close()}
          onCancel={() => setConfirm(false)}
        />
      </Show>
    </>
  );
}

/** Инкассация: забрать наличные посреди смены. Выручка не меняется — меньше становится только то, что должно лежать в кассе */
function CollectCash(props: { shift: ShiftView }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [open, setOpen] = createSignal(false);
  const [amount, setAmount] = createSignal('');
  const [note, setNote] = createSignal('');
  const left = () => props.shift.cashExpected - toInt(amount());
  const tooMuch = () => !props.shift.moneyHidden && left() < 0;

  const collect = () =>
    run(async () => {
      await post<ShiftView>('/shift/collect', { amount: toInt(amount()), note: note() });
      toast.ok(`Из кассы забрали ${sum(toInt(amount()))}`);
      setOpen(false);
      setAmount('');
      setNote('');
      await refresh();
    });

  return (
    <Card
      title="Забрать из кассы"
      action={
        <Show when={!open()}>
          <Button onClick={() => setOpen(true)}>Забрать наличные</Button>
        </Show>
      }
    >
      <div class="space-y-4 p-4">
        <Show when={!open() && props.shift.collections.length === 0}>
          <p class="text-sm text-muted">Инкассация посреди смены: передать деньги владельцу или в банк. Выручка смены не меняется.</p>
        </Show>
        <Show when={props.shift.collections.length > 0}>
          <ul class="space-y-1">
            <For each={props.shift.collections}>
              {(c) => (
                <li class="flex items-baseline justify-between gap-3 text-sm">
                  <span class="min-w-0 truncate text-muted">
                    {clock(c.at)} · {c.operator}
                    {c.note && ` · ${c.note}`}
                  </span>
                  <span class="num shrink-0 font-bold">{sum(c.amount)}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={open()}>
          <Field label="Сколько забираете">
            <MoneyInput value={amount()} onChange={setAmount} placeholder="0" autofocus />
          </Field>
          <Field label="Заметка" hint="Необязательно: кому или зачем">
            <Input value={note()} onValue={setNote} maxLength={200} />
          </Field>
          <Show when={!props.shift.moneyHidden && toInt(amount()) > 0}>
            <Note tone={tooMuch() ? 'out' : undefined}>{tooMuch() ? `В кассе должно быть ${sum(props.shift.cashExpected)} — столько забрать нельзя.` : `В кассе останется ${sum(left())}.`}</Note>
          </Show>
          <div class="grid grid-cols-[1fr_2fr] gap-2">
            <Button onClick={() => setOpen(false)}>Отмена</Button>
            <Button variant="primary" busy={busy()} disabled={toInt(amount()) <= 0 || tooMuch()} onClick={() => void collect()}>
              Забрать{toInt(amount()) > 0 ? ` ${sum(toInt(amount()))}` : ''}
            </Button>
          </div>
        </Show>
      </div>
    </Card>
  );
}

function ShiftSessions(props: { sessions: SessionView[] }) {
  return (
    <Card title="Завершённые за смену" action={<span class="num text-[13px] text-muted">{props.sessions.length}</span>}>
      <Show when={props.sessions.length > 0} fallback={<Empty title="Пока пусто" text="Здесь появятся сессии, завершённые в эту смену." />}>
        <SessionList sessions={props.sessions} />
      </Show>
    </Card>
  );
}

function PastShifts(props: { shifts: ShiftView[]; onReport: (id: number) => void }) {
  return (
    <Card title="Прошлые смены" class="self-start">
      <Show when={props.shifts.length > 0} fallback={<Empty title="Смен ещё не было" />}>
        <ul class="divide-y divide-border">
          <For each={props.shifts}>
            {(s) => (
              <li class="px-4 py-3">
                <div class="flex items-baseline justify-between gap-3">
                  <div class="text-sm font-bold">
                    {dayClock(s.openedAt)} — {s.closedAt ? clock(s.closedAt) : '…'}
                  </div>
                  <Show when={!s.moneyHidden}>
                    <div class="flex shrink-0 items-baseline gap-3">
                      <button type="button" class="text-[12px] font-semibold text-accent hover:underline" onClick={() => props.onReport(s.id)}>
                        Z-отчёт
                      </button>
                      <span class="num text-sm font-bold">{sum(s.cash.net + s.card.net + s.other.net)}</span>
                    </div>
                  </Show>
                </div>
                <div class="mt-0.5 text-[12px] text-muted">
                  {s.openedBy}
                  {s.closedBy && s.closedBy !== s.openedBy && ` → ${s.closedBy}`} · сессий {s.sessionsStarted}
                  {!s.moneyHidden && ` · наличными ${sum(s.cash.net)} · картой ${sum(s.card.net)}${s.collected > 0 ? ` · забрали ${sum(s.collected)}` : ''}`}
                </div>
                <div class="mt-1 text-[12px]">
                  <Show when={!s.moneyHidden}>
                    <Show when={s.discrepancy} fallback={<span class="text-in">Касса сошлась</span>}>
                      <span class={cn('font-semibold', s.discrepancy! < 0 ? 'text-out' : 'text-warn')}>Расхождение {signed(s.discrepancy!)} сум</span>
                    </Show>
                  </Show>
                  <Show when={s.note}>
                    <span class="text-muted">{s.moneyHidden ? s.note : ` · ${s.note}`}</span>
                  </Show>
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Card>
  );
}
