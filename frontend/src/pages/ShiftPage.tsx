import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { money } from '../shared/validate';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useMediaQuery, usePolling } from '../shared/hooks';
import { EXPENSE_LABELS, formatDateTime, formatDuration, formatTime, formatUZS, kgText, lineAmount, parseKg, plural } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Field, Money, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, Toolbar, cardItem, cardList, cartLine, itemMain, itemSide, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError, kvGrid, sectionTitle, kpi, kpiLabel, kpiValue, kpiSub } from '../shared/ui';
import type { BarRevisionRow, Expense, Handover, ModuleKey, ShiftBreakdownRow, ShiftListRow, ShiftSummary } from '../shared/types';
import OpenShiftSheet from '../components/OpenShiftSheet';
import DataTable from '../components/DataTable';
import { Checklist, HandoverNote } from '../components/ShiftHandover';
import ExpenseSheet from '../components/ExpenseSheet';
import { useTerms } from '../shared/industry';
import { cn } from '@/lib/utils';
import { Card, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';

function Diff({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  if (value === 0) return <Badge tone="success" icon="check">сходится</Badge>;
  return value < 0 ? <Badge tone="danger">недостача {formatUZS(-value)}</Badge> : <Badge tone="warning">излишек {formatUZS(value)}</Badge>;
}

/** Строку выключенного модуля не показываем — если только по ней уже есть деньги (старые данные) */
function useModuleLine() {
  const { hasModule } = useAuth();
  return (m: ModuleKey, value: number) => hasModule(m) || value !== 0;
}

/** Движение наличных в кассе смены — из чего складывается ожидаемая сумма */
function CashBlock({ s }: { s: ShiftSummary }) {
  const show = useModuleLine();
  const t = useTerms();
  return (
    <Card className="border-l-[3px] border-l-money-in">
      <CardTitle>
        <Icon name="cash" size={20} /> Наличные в кассе
      </CardTitle>
      <div className={lineStack}>
        <div {...lineRow()}><span className={lineLabel}>На начало смены</span><span className={lineValue}>{formatUZS(s.cashStart)}</span></div>
        {show('stations', s.cash.sessions) && <div {...lineRow('sub')}><span className={lineLabel}>+ Сессии (время и бар на столе)</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.sessions)}</span></div>}
        {show('salon', s.cash.services ?? 0) && <div {...lineRow('sub')}><span className={lineLabel}>+ Салон (услуги и товары визитов)</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.services ?? 0)}</span></div>}
        {show('bar', s.cash.bar) && <div {...lineRow('sub')}><span className={lineLabel}>+ {t.salesLine}</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.bar)}</span></div>}
        {show('debts', s.cash.debtRepayments) && <div {...lineRow('sub')}><span className={lineLabel}>+ Погашения долгов</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.debtRepayments)}</span></div>}
        {s.cash.refunds !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>− Возвраты клиентам</span><span className={cn(lineValue, 'text-money-out print:text-black')}>{formatUZS(s.cash.refunds)}</span></div>}
        {show('expenses', s.cash.expenses) && <div {...lineRow('sub')}><span className={lineLabel}>− Расходы наличными</span><span className={lineValue}><Money value={-s.cash.expenses} tone="out" /></span></div>}
        {s.withdrawals > 0 && <div {...lineRow('sub')}><span className={lineLabel}>− Инкассация</span><span className={lineValue}><Money value={-s.withdrawals} tone="out" /></span></div>}
        {s.deposits > 0 && <div {...lineRow('sub')}><span className={lineLabel}>+ Внесение</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.deposits)}</span></div>}
        <div {...lineRow('total')}><span className={lineLabel}>Должно быть в кассе</span><span className={lineValue}>{formatUZS(s.expectedCash)}</span></div>
      </div>
    </Card>
  );
}

function CloseShiftSheet({ s, onClose, onDone }: { s: ShiftSummary; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const navigate = useNavigate();
  const [cash, setCash] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [handoverNote, setHandoverNote] = useState('');
  const [done, setDone] = useState<string[]>([]);
  const handover = usePolling(() => api<Handover>('/api/shifts/handover'), 0);
  const diff = cash === null ? null : cash - s.expectedCash;
  const blocked = s.activeSessions > 0;
  // Ревизия бара: пересчитать, сколько каждого товара осталось на баре
  const { hasModule } = useAuth();
  const t = useTerms();
  const barItems = hasModule('bar') ? s.barExpected ?? [] : [];
  const [counts, setCounts] = useState<Record<number, string>>({});
  // На вес — в поле килограммы строкой, в расчётах граммы
  const factOf = (b: { byWeight?: boolean }, v: string) => (b.byWeight ? parseKg(v) ?? 0 : Number(v));
  const uncounted = barItems.filter((b) => counts[b.productId] === undefined || counts[b.productId] === '').length;
  const shortage = barItems.reduce((sum, b) => {
    const v = counts[b.productId];
    return v === undefined || v === '' ? sum : sum + lineAmount(b.price, b.expected - factOf(b, v), b.byWeight);
  }, 0);
  const form = useFormError([
    ['cashActual', money(cash, 'Пересчитайте кассу и укажите наличные по факту — можно 0', 0)],
    ['barCount', uncounted > 0 && `Пересчитайте бар: осталось ${uncounted} ${plural(uncounted, 'товар', 'товара', 'товаров')}`],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const barCount = barItems.map((b) => ({ productId: b.productId, actual: factOf(b, counts[b.productId]) }));
    const r = await run(() => api('/api/shifts/close', { method: 'POST', body: { cashActual: cash ?? 0, note: note.trim(), handoverNote: handoverNote.trim(), checklist: done, barCount } }), {
      success: 'Смена сдана',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet
      title="Закрыть смену"
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText="Сдать смену" tone="danger" onPrimary={submit} loading={pending} disabled={blocked} />}
    >
      {blocked && (
        <Alert variant="danger">
          <Icon name="alert" size={20} />
          <span className="min-w-0 flex-1">Идут активные сессии: {s.activeSessions}. Закройте их перед сдачей смены.</span>
          <Button tone="secondary" size="sm" onClick={() => navigate('/stations')}>К столам</Button>
        </Alert>
      )}
      <div className={lineStack}>
        <div {...lineRow()}><span className={lineLabel}>Выручка смены</span><span className={lineValue}>{formatUZS(s.revenue)}</span></div>
        <div {...lineRow()}><span className={lineLabel}>Карта / терминал</span><span className={cn(lineValue, 'text-money-card print:text-black')}>{formatUZS(s.card.totalIn)}</span></div>
        <div {...lineRow()}><span className={lineLabel}>Выдано в долг</span><span className={cn(lineValue, 'text-money-debt print:text-black')}>{formatUZS(s.debtsIssued)}</span></div>
        <div {...lineRow('total')}><span className={lineLabel}>Наличных должно быть</span><span className={lineValue}>{formatUZS(s.expectedCash)}</span></div>
      </div>
      <Field label="Наличные по факту * — пересчитайте кассу" error={form.of('cashActual')}>
        <MoneyInput value={cash} onChange={setCash} />
      </Field>
      {diff !== null && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Расхождение</span>
          <Diff value={diff} />
        </div>
      )}
      {barItems.length > 0 && (
        <Field label={`${t.revision} * — сколько осталось по факту`} error={form.of('barCount')} hint="Как сверка наличных, только по товару: пересчитайте товар и впишите, сколько каждого есть на самом деле">
          <div className={lineStack}>
            {barItems.map((b) => {
              const v = counts[b.productId];
              const d = v === undefined || v === '' ? null : factOf(b, v) - b.expected;
              const q = (n: number) => (b.byWeight ? `${kgText(n)} кг` : `${n} шт`);
              return (
                <div className={cartLine} key={b.productId}>
                  <div className="min-w-0 flex-1">
                    <div className={itemTitle}>{b.name}</div>
                    <div className={itemSub}>
                      по программе {b.byWeight ? `${kgText(b.expected)} кг` : b.expected}
                      {d !== null && d !== 0 && <b className={d < 0 ? 'text-money-out' : 'text-money-in'}> · {d > 0 ? '+' : ''}{q(d)} ({formatUZS(lineAmount(b.price, Math.abs(d), b.byWeight))})</b>}
                      {d === 0 && <span className="text-money-in"> · сходится</span>}
                    </div>
                  </div>
                  <div className="w-[176px] shrink-0 max-[380px]:w-[150px]">
                    {b.byWeight ? (
                      <Input type="text" inputMode="decimal" placeholder="кг" value={v ?? ''} onChange={(e) => setCounts((c) => ({ ...c, [b.productId]: e.target.value.replace(/[^\d.,]/g, '') }))} aria-label={`По факту, кг: ${b.name}`} />
                    ) : (
                      <NumberStepper value={v ?? ''} onChange={(x) => setCounts((c) => ({ ...c, [b.productId]: x }))} min={0} max={100000} label={`По факту: ${b.name}`} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <Button tone="ghost" size="sm" icon="check" onClick={() => setCounts(Object.fromEntries(barItems.map((b) => [b.productId, b.byWeight ? kgText(b.expected) : String(b.expected)])))}>
              Всё сходится
            </Button>
            {uncounted < barItems.length && (
              <span className="text-[14px]">
                {shortage > 0 ? <>Недостача <b className="text-money-out">{formatUZS(shortage)}</b></> : shortage < 0 ? <>Излишек <b className="text-money-in">{formatUZS(-shortage)}</b></> : <span className="text-money-in">Товар сходится</span>}
              </span>
            )}
          </div>
        </Field>
      )}
      <Checklist title="Перед сдачей смены" items={handover.data?.checklistClose ?? []} done={done} onChange={setDone} />
      <Field label="Записка следующей смене" hint="Её увидит кассир, который откроет следующую смену: сломанный джойстик, кто обещал вернуться, что докупить">
        <Textarea value={handoverNote} maxLength={1000} rows={3} onChange={(e) => setHandoverNote(e.target.value)} placeholder="Например: PS 3 — джойстик заедает. Азиз вернётся в 20:00 за сдачей." />
      </Field>
      <Field label="Комментарий для владельца">
        <Input type="text" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Необязательно" />
      </Field>
    </Sheet>
  );
}

function CashMoveSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [kind, setKind] = useState<'withdrawal' | 'deposit'>('withdrawal');
  const [amount, setAmount] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const form = useFormError([['amount', money(amount, 'Укажите сумму')]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => api('/api/shifts/cash-movements', { method: 'POST', body: { kind, amount: amount ?? 0, comment: comment.trim() } }), {
      success: kind === 'withdrawal' ? 'Инкассация записана' : 'Внесение записано',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet title="Движение наличных" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Записать" onPrimary={submit} loading={pending} />}>
      <Segmented block value={kind} onChange={setKind} options={[{ value: 'withdrawal', label: 'Изъятие (инкассация)' }, { value: 'deposit', label: 'Внесение' }]} />
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} autoFocus />
      </Field>
      <Field label="Комментарий">
        <Input type="text" value={comment} maxLength={200} onChange={(e) => setComment(e.target.value)} placeholder="Кто забрал / зачем" />
      </Field>
    </Sheet>
  );
}

function ConfirmShiftSheet({ row, onClose, onDone }: { row: ShiftListRow; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [cash, setCash] = useState<number | null>(row.cashActual);
  const [note, setNote] = useState(row.note);
  async function submit() {
    const r = await run(() => api(`/api/shifts/${row.id}/confirm`, { method: 'POST', body: { cashActual: cash ?? undefined, note } }), { success: 'Смена подтверждена' });
    if (r) onDone();
  }
  return (
    <Sheet title={`Смена #${row.id}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Подтвердить" tone="success" onPrimary={submit} loading={pending} />}>
      <dl className={kvGrid}>
        <dt>Открыта</dt><dd>{formatDateTime(row.openedAt)} · {row.openedBy ?? '—'}</dd>
        <dt>Закрыта</dt><dd>{formatDateTime(row.closedAt)} · {row.closedBy ?? '—'}</dd>
        <dt>Выручка</dt><dd>{formatUZS(row.revenue)}</dd>
        <dt>Наличных по программе</dt><dd>{formatUZS(row.cashExpected)}</dd>
        <dt>Карта</dt><dd>{formatUZS(row.cardExpected)}</dd>
        {row.checklist.open.length + row.checklist.close.length > 0 && (
          <>
            <dt>Чек-лист</dt>
            <dd>открытие {row.checklist.open.length} · закрытие {row.checklist.close.length} отмечено</dd>
          </>
        )}
      </dl>
      {row.handoverNote && <HandoverNote note={{ shiftId: row.id, text: row.handoverNote, by: row.closedBy, closedAt: row.closedAt ?? '' }} title="Записка следующей смене" />}
      <BarRevisionView rows={row.barRevision} shortage={row.barShortage} />
      <Field label="Наличные по факту" hint="Исправление попадёт в аудит">
        <MoneyInput value={cash} onChange={setCash} />
      </Field>
      <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Расхождение</span><Diff value={cash === null ? null : cash - row.cashExpected} /></div>
      <Field label="Комментарий">
        <Input type="text" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/** Итог ревизии бара за смену: что не сошлось и недостача в деньгах */
function BarRevisionView({ rows, shortage }: { rows: BarRevisionRow[] | null | undefined; shortage: number | null | undefined }) {
  const t = useTerms();
  if (!rows || !rows.length) return null;
  const off = rows.filter((r) => r.actual !== r.expected);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
        <span>{t.revision}</span>
        {shortage ? (
          <b className={cn('text-[14px] tracking-normal normal-case', shortage > 0 ? 'text-money-out' : 'text-money-in')}>
            {shortage > 0 ? `недостача ${formatUZS(shortage)}` : `излишек ${formatUZS(-shortage)}`}
          </b>
        ) : (
          <span className="text-[14px] tracking-normal text-money-in normal-case">сходится</span>
        )}
      </div>
      {off.length > 0 && (
        <div className={lineStack}>
          {off.map((r) => (
            <div {...lineRow('sub')} key={r.productId}>
              <span className={lineLabel}>
                <span>
                  {r.name}
                  <small style={{ display: 'block' }}>по программе {r.byWeight ? `${kgText(r.expected)} кг` : r.expected} · по факту {r.byWeight ? `${kgText(r.actual)} кг` : r.actual}</small>
                </span>
              </span>
              <span className={cn(lineValue, r.actual < r.expected ? 'text-money-out' : 'text-money-in')}>
                {r.actual - r.expected > 0 ? '+' : ''}
                {r.byWeight ? `${kgText(r.actual - r.expected)} кг` : r.actual - r.expected}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Таблица отчёта: точка или сотрудник — сессий, наиграно, сумма */
function BreakdownTable({ title, rows }: { title: string; rows: ShiftBreakdownRow[] }) {
  if (!rows.length) return null;
  return (
    <div>
      <div className="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{title}</div>
      <div className={lineStack}>
        {rows.map((r) => (
          <div {...lineRow('sub')} key={r.name}>
            <span className={lineLabel}>
              <span>
                {r.name}
                <small style={{ display: 'block' }}>{r.sessions} сесс. · {formatDuration(r.minutes)}</small>
              </span>
            </span>
            <span className={lineValue}>{formatUZS(r.total)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Отчёт смены только для просмотра: сколько наиграно, по точкам и кто открывал время */
function ShiftReport({ s }: { s: ShiftSummary }) {
  const navigate = useNavigate();
  const { hasModule } = useAuth();
  const t = useTerms();
  // Сессии, «наиграно» и точки — только там, где время продают по точкам (клуб, бильярд)
  if (!hasModule('stations') && !s.sessionsCount) return null;
  return (
    <Card>
      <CardTitle><Icon name="chart" size={20} /> Отчёт смены</CardTitle>
      <div className="mb-2.5 text-[14px] text-muted-foreground">
        {s.sessionsCount} сесс. · наиграно {formatDuration(s.totalMinutes)} · время {formatUZS(s.timeRevenue)} · {t.sales.toLowerCase()} {formatUZS(s.barRevenue)}
        {s.discounts > 0 ? ` · скидки ${formatUZS(s.discounts)}` : ''}
      </div>
      {(s.byStation?.length ?? 0) === 0 ? (
        <div className="text-[14px] text-muted-foreground">Закрытых сессий пока нет</div>
      ) : (
        <div className="flex flex-col gap-3">
          <BreakdownTable title="По точкам" rows={s.byStation ?? []} />
          {(s.byStaff?.length ?? 0) > 1 && <BreakdownTable title="Кто открывал время" rows={s.byStaff ?? []} />}
        </div>
      )}
      <Button tone="ghost" size="sm" icon="history" className="mt-2" onClick={() => navigate(`/history?shiftId=${s.id}`)}>
        Все сессии смены
      </Button>
    </Card>
  );
}

/** Прошлая смена для кассира/оператора: только просмотр */
function ShiftReportSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const q = usePolling(() => api<ShiftSummary>(`/api/shifts/${id}`), 0, [id]);
  const s = q.data;
  return (
    <Sheet title={`Смена #${id}`} onClose={onClose}>
      {q.error ? (
        <ErrorState message={q.error} onRetry={q.refresh} />
      ) : !s ? (
        <Skeleton lines={6} />
      ) : (
        <div className="flex flex-col gap-2.5">
          <dl className={kvGrid}>
            <dt>Открыта</dt><dd>{formatDateTime(s.openedAt)} · {s.openedBy ?? '—'}</dd>
            <dt>Закрыта</dt><dd>{s.closedAt ? `${formatDateTime(s.closedAt)} · ${s.closedBy ?? '—'}` : 'ещё открыта'}</dd>
            <dt>Выручка</dt><dd>{formatUZS(s.revenue)}</dd>
            <dt>Наличные</dt><dd>{formatUZS(s.cash.totalIn)}</dd>
            <dt>Карта</dt><dd>{formatUZS(s.card.totalIn)}</dd>
            {s.discrepancy !== null && (<><dt>Касса</dt><dd><Diff value={s.discrepancy} /></dd></>)}
          </dl>
          <BarRevisionView rows={s.barRevision} shortage={s.barShortage} />
          <ShiftReport s={s} />
        </div>
      )}
    </Sheet>
  );
}

export default function ShiftPage() {
  const { can, canAny, user, hasModule } = useAuth();
  const show = useModuleLine();
  const t = useTerms();
  const timed = hasModule('stations');
  const withExpenses = hasModule('expenses');
  const { refresh: refreshSummary } = useSummary();
  const cur = usePolling(() => api<{ shift: ShiftSummary | null }>('/api/shifts/current'), 15000);
  const s = cur.data?.shift ?? null;
  // Модуль «Расходы» выключен — расходы смены не запрашиваем (сервер ответил бы «модуль выключен»)
  const expenses = usePolling(
    () => (s && withExpenses && canAny('expenses.manage', 'reports.view') ? api<{ rows: Expense[] }>(`/api/expenses?shiftId=${s.id}`) : Promise.resolve({ rows: [] as Expense[] })),
    0,
    [s?.id, withExpenses, canAny('expenses.manage', 'reports.view')],
  );
  // Владелец/админ видят все смены; кассир и оператор — свои (только просмотр)
  const history = usePolling(() => api<ShiftListRow[]>('/api/shifts?limit=20'), 0);
  const manager = canAny('reports.view', 'shift.confirm');
  const [reportId, setReportId] = useState<number | null>(null);
  // Записка прошлой смены и чек-листы клуба — видны всю смену, пока она открыта
  const handover = usePolling(() => (s ? api<Handover>('/api/shifts/handover') : Promise.resolve(null)), 0, [s?.id]);
  const [sheet, setSheet] = useState<'open' | 'close' | 'expense' | 'cash' | null>(null);
  const [confirmRow, setConfirmRow] = useState<ShiftListRow | null>(null);

  const reloadAll = async () => {
    await Promise.all([cur.refresh(), expenses.refresh(), history.refresh(), refreshSummary()]);
  };
  usePageRefresh(reloadAll);
  const done = () => {
    setSheet(null);
    reloadAll();
  };
  const desktop = useMediaQuery('(min-width: 1024px)');
  const past = (history.data ?? []).filter((r) => r.status !== 'open');
  // Принятая смена окончательна; свою смену принимает другой человек
  const canConfirm = (r: ShiftListRow) => can('shift.confirm') && r.status !== 'confirmed' && r.openedById !== user?.id && r.closedById !== user?.id;
  const statusBadge = (r: ShiftListRow) => (r.status === 'confirmed' ? <Badge tone="success">подтверждена</Badge> : <Badge tone="warning">ждёт подтверждения</Badge>);

  const pastShifts = (
    <>
      <div className={sectionTitle}><Icon name="history" size={20} /> {manager ? 'Прошлые смены' : 'Мои прошлые смены'}</div>
      {history.loading && !history.data ? (
        <Skeleton lines={3} />
      ) : past.length === 0 ? (
        <EmptyState icon="history" title="Сданных смен пока нет" />
      ) : desktop ? (
        <DataTable
          rows={past}
          rowKey={(r) => r.id}
          caption="Прошлые смены"
          expand={(r) => (
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,300px)] items-start gap-4">
              <dl className={kvGrid}>
                <dt>Открыта</dt><dd>{formatDateTime(r.openedAt)} · {r.openedBy ?? '—'}</dd>
                <dt>Закрыта</dt><dd>{formatDateTime(r.closedAt)} · {r.closedBy ?? '—'}</dd>
                <dt>Наличных по программе</dt><dd>{formatUZS(r.cashExpected)}</dd>
                <dt>Наличных по факту</dt><dd>{r.cashActual === null ? '—' : formatUZS(r.cashActual)}</dd>
                <dt>Карта</dt><dd>{formatUZS(r.cardExpected)}</dd>
                <dt>Сессий</dt><dd>{r.sessionsCount} · {formatDuration(r.totalMinutes)}</dd>
                {r.confirmedBy && (<><dt>Подтвердил</dt><dd>{r.confirmedBy} · {formatDateTime(r.confirmedAt)}</dd></>)}
                {r.note && (<><dt>Комментарий</dt><dd>{r.note}</dd></>)}
                {r.checklist.open.length + r.checklist.close.length > 0 && (<><dt>Чек-лист</dt><dd>открытие {r.checklist.open.length} · закрытие {r.checklist.close.length} отмечено</dd></>)}
              </dl>
              <div className="flex flex-col gap-2.5">
                {r.handoverNote && <HandoverNote note={{ shiftId: r.id, text: r.handoverNote, by: r.closedBy, closedAt: r.closedAt ?? '' }} title="Записка следующей смене" />}
                <BarRevisionView rows={r.barRevision} shortage={r.barShortage} />
                <Button tone="secondary" icon="chart" block onClick={() => setReportId(r.id)}>
                  Отчёт смены
                </Button>
                {canConfirm(r) && (
                  <Button tone="success" icon="check" block onClick={() => setConfirmRow(r)}>
                    Проверить и подтвердить
                  </Button>
                )}
              </div>
            </div>
          )}
          columns={[
            {
              key: 'id',
              title: 'Смена',
              render: (r) => (
                <span className="flex flex-col [&_small]:whitespace-nowrap [&_small]:text-[12.5px] [&_small]:text-muted-foreground">
                  <b>#{r.id}</b>
                  <small>{formatDateTime(r.closedAt)}</small>
                </span>
              ),
            },
            { key: 'by', title: 'Кассир', render: (r) => r.closedBy ?? '—' },
            { key: 'rev', title: 'Выручка', align: 'right', render: (r) => <span className="whitespace-nowrap tabular-nums">{formatUZS(r.revenue ?? r.cashExpected + r.cardExpected)}</span> },
            { key: 'd', title: 'Касса', align: 'right', render: (r) => <Diff value={r.discrepancy} /> },
            { key: 's', title: 'Статус', align: 'right', render: (r) => statusBadge(r) },
          ]}
        />
      ) : (
        <div className={cardList}>
          {past.map((r) => (
            <button key={r.id} type="button" {...cardItem({ button: true })} onClick={() => (canConfirm(r) ? setConfirmRow(r) : setReportId(r.id))}>
              <div className={itemMain}>
                <div className={itemTitle}>
                  Смена #{r.id} · {formatDateTime(r.closedAt)}
                </div>
                <div className={itemSub}>
                  {r.closedBy ?? '—'} · выручка {formatUZS(r.revenue ?? r.cashExpected + r.cardExpected)}{timed || r.sessionsCount ? ` · ${r.sessionsCount} сесс.` : ''}
                  {r.barShortage ? ` · товар: ${r.barShortage > 0 ? 'недостача' : 'излишек'} ${formatUZS(Math.abs(r.barShortage))}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <Diff value={r.discrepancy} />
                {statusBadge(r)}
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div>
      <Toolbar updatedAt={cur.updatedAt} onRefresh={reloadAll}>
        {s && withExpenses && can('expenses.manage') && (
          <Button tone="secondary" size="sm" icon="plus" onClick={() => setSheet('expense')}>
            Расход
          </Button>
        )}
        {s && canAny('shift.close', 'shift.confirm') && (
          <Button tone="secondary" size="sm" icon="cash" onClick={() => setSheet('cash')}>
            Инкассация
          </Button>
        )}
      </Toolbar>
      {cur.error && <ErrorState message={cur.error} onRetry={cur.refresh} />}

      {cur.loading && !cur.data ? (
        <Skeleton card lines={6} />
      ) : !s ? (
        <div className={desktop && past.length > 0 ? 'grid grid-cols-[300px_minmax(0,1fr)] items-start gap-4' : ''}>
        <Card className="lg:sticky lg:top-[calc(var(--header-h,64px)+12px)]">
          <EmptyState
            icon="shift"
            title="Смена закрыта"
            text={
              can('shift.open')
                ? timed ? 'Откройте смену, чтобы стартовать сессии и продавать. Касса начнёт считаться с этого момента.' : 'Откройте смену, чтобы принимать оплату. Касса начнёт считаться с этого момента.'
                : desktop
                  ? 'Смену открывает кассир. Сданная смена появится в списке справа — откройте строку, проверьте кассу и примите её.'
                  : 'Смену открывает кассир. Когда он сдаст смену, она появится в истории ниже — проверьте и примите её.'
            }
            action={
              can('shift.open') ? (
                <Button tone="success" icon="play" onClick={() => setSheet('open')}>
                  Открыть смену
                </Button>
              ) : undefined
            }
          />
        </Card>
        {desktop && past.length > 0 && <div className="[&>.section-title:first-child]:mt-0">{pastShifts}</div>}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle style={{ marginBottom: 2 }}>
                  Смена #{s.id} <Badge tone="success">открыта</Badge>
                </CardTitle>
                <div className="text-muted-foreground" style={{ fontSize: 14 }}>
                  с {formatTime(s.openedAt)} · {s.openedBy ?? '—'}{timed ? ` · ${s.sessionsCount} сесс. · ${formatDuration(s.totalMinutes)}` : ''}
                </div>
              </div>
            </div>
          </Card>

          {handover.data?.note && <HandoverNote note={handover.data.note} />}
          {(handover.data?.checklistOpen.length ?? 0) > 0 && (
            <div className="text-muted-foreground flex items-center gap-1.5 text-[13px]">
              <Icon name="check" size={16} />
              Чек-лист открытия: отмечено {s.checklist.open.length} из {handover.data!.checklistOpen.length}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4">
            <div className={kpi('in')}><span className={kpiLabel}><Icon name="chart" size={16} />Выручка</span><span className={kpiValue}>{formatUZS(s.revenue)}</span><span className={kpiSub}>{s.servicesRevenue ? `услуги ${formatUZS(s.servicesRevenue)} · ` : ''}{show('stations', s.timeRevenue) ? `время ${formatUZS(s.timeRevenue)} · ` : ''}{t.sales.toLowerCase()} {formatUZS(s.barRevenue)}</span></div>
            <div className={kpi()}><span className={kpiLabel}><Icon name="cash" size={16} />В кассе (ожид.)</span><span className={kpiValue}>{formatUZS(s.expectedCash)}</span></div>
            <div className={kpi('card')}><span className={kpiLabel}><Icon name="card" size={16} />Карта</span><span className={kpiValue}>{formatUZS(s.card.totalIn)}</span></div>
            {show('debts', s.debtsIssued) && <div className={kpi('debt')}><span className={kpiLabel}><Icon name="debt" size={16} />Выдано в долг</span><span className={kpiValue}>{formatUZS(s.debtsIssued)}</span></div>}
          </div>

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          <CashBlock s={s} />

          <Card className="border-l-[3px] border-l-money-card">
            <CardTitle><Icon name="card" size={20} /> Карта / терминал</CardTitle>
            <div className={lineStack}>
              {show('stations', s.card.sessions) && <div {...lineRow('sub')}><span className={lineLabel}>Сессии</span><span className={lineValue}>{formatUZS(s.card.sessions)}</span></div>}
              {show('salon', s.card.services ?? 0) && <div {...lineRow('sub')}><span className={lineLabel}>Салон</span><span className={lineValue}>{formatUZS(s.card.services ?? 0)}</span></div>}
              {show('bar', s.card.bar) && <div {...lineRow('sub')}><span className={lineLabel}>{t.sales}</span><span className={lineValue}>{formatUZS(s.card.bar)}</span></div>}
              {show('debts', s.card.debtRepayments) && <div {...lineRow('sub')}><span className={lineLabel}>Погашения долгов</span><span className={lineValue}>{formatUZS(s.card.debtRepayments)}</span></div>}
              {show('expenses', s.card.expenses) && <div {...lineRow('sub')}><span className={lineLabel}>Расходы картой</span><span className={lineValue}><Money value={-s.card.expenses} tone="out" /></span></div>}
              <div {...lineRow('total')}><span className={lineLabel}>Баланс по карте</span><span className={lineValue}>{formatUZS(s.card.net)}</span></div>
            </div>
          </Card>
          </div>

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          {(expenses.data?.rows ?? []).length > 0 && (
            <Card>
              <CardTitle><Icon name="wallet" size={20} /> Расходы смены</CardTitle>
              <div className={lineStack}>
                {(expenses.data?.rows ?? []).map((e) => (
                  <div {...lineRow()} key={e.id}>
                    <span className={lineLabel}>
                      <span>
                        {e.comment || EXPENSE_LABELS[e.category]}
                        <small style={{ display: 'block' }}>{EXPENSE_LABELS[e.category]} · {e.paymentMethod === 'cash' ? 'наличные' : 'карта'} · {formatTime(e.createdAt)}</small>
                      </span>
                    </span>
                    <span className={lineValue}><Money value={-e.amount} tone="out" /></span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {s.movements.length > 0 && (
            <Card>
              <CardTitle><Icon name="cash" size={20} /> Инкассация и внесения</CardTitle>
              <div className={lineStack}>
                {s.movements.map((m) => (
                  <div {...lineRow()} key={m.id}>
                    <span className={lineLabel}><span>{m.kind === 'withdrawal' ? 'Изъятие' : 'Внесение'}{m.comment ? ` · ${m.comment}` : ''}<small style={{ display: 'block' }}>{formatTime(m.createdAt)} · {m.user}</small></span></span>
                    <span className={lineValue}><Money value={m.kind === 'withdrawal' ? -m.amount : m.amount} tone="auto" signed /></span>
                  </div>
                ))}
              </div>
            </Card>
          )}
          </div>

          <ShiftReport s={s} />

          {can('shift.close') && (
            <Button tone="danger" icon="stop" block size="lg" onClick={() => setSheet('close')}>
              Закрыть смену
            </Button>
          )}
        </div>
      )}

      {(manager || past.length > 0) && !(desktop && !s && past.length > 0) && pastShifts}
      {reportId !== null && <ShiftReportSheet id={reportId} onClose={() => setReportId(null)} />}
      {sheet === 'open' && <OpenShiftSheet onClose={() => setSheet(null)} onDone={done} />}
      {sheet === 'close' && s && <CloseShiftSheet s={s} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === 'expense' && <ExpenseSheet onClose={() => setSheet(null)} onDone={done} />}
      {sheet === 'cash' && <CashMoveSheet onClose={() => setSheet(null)} onDone={done} />}
      {confirmRow && (
        <ConfirmShiftSheet
          row={confirmRow}
          onClose={() => setConfirmRow(null)}
          onDone={() => {
            setConfirmRow(null);
            reloadAll();
          }}
        />
      )}
    </div>
  );
}
