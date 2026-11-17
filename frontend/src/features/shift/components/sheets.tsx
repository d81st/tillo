import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { money } from '../../../shared/validate';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatDateTime, formatDuration, formatUZS, kgText, lineAmount, parseKg, plural } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Badge, Button, ErrorState, Field, Money, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, cartLine, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError, kvGrid } from '../../../shared/ui';
import type { BarRevisionRow, Handover, ShiftBreakdownRow, ShiftListRow, ShiftSummary } from '../shift.types';
import type { ModuleKey } from '../../../shared/types';
import { Checklist, HandoverNote } from './ShiftHandover';
import { useTerms } from '../../../shared/industry';
import { cn } from '@/lib/utils';
import { Card, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import * as shiftApi from '../shift.api';

export function Diff({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  if (value === 0) return <Badge tone="success" icon="check">сходится</Badge>;
  return value < 0 ? <Badge tone="danger">недостача {formatUZS(-value)}</Badge> : <Badge tone="warning">излишек {formatUZS(value)}</Badge>;
}

/** Строку выключенного модуля не показываем — если только по ней уже есть деньги (старые данные) */
export function useModuleLine() {
  const { hasModule } = useAuth();
  return (m: ModuleKey, value: number) => hasModule(m) || value !== 0;
}

/** Движение наличных в кассе смены — из чего складывается ожидаемая сумма */
export function CashBlock({ s }: { s: ShiftSummary }) {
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
        {(s.cash.rooms ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>+ Номера, доплата при выезде</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.rooms ?? 0)}</span></div>}
        {(s.cash.prepaid ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>+ Предоплата (номера, абонементы)</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.prepaid ?? 0)}</span></div>}
        {(s.cash.tournaments ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>+ Взносы за турниры</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.tournaments ?? 0)}</span></div>}
        {(s.cash.tuition ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>+ Оплата обучения</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.tuition ?? 0)}</span></div>}
        {(s.cash.tips ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>+ Чаевые официантам</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s.cash.tips ?? 0)}</span></div>}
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

export function CloseShiftSheet({ s, onClose, onDone }: { s: ShiftSummary; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const navigate = useNavigate();
  const [cash, setCash] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [handoverNote, setHandoverNote] = useState('');
  const [done, setDone] = useState<string[]>([]);
  const handover = usePolling(() => shiftApi.getHandover<Handover>(), 0);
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
    const r = await run(() => shiftApi.closeShift({ cashActual: cash ?? 0, note: note.trim(), handoverNote: handoverNote.trim(), checklist: done, barCount }), {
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

export function CashMoveSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [kind, setKind] = useState<'withdrawal' | 'deposit'>('withdrawal');
  const [amount, setAmount] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const form = useFormError([['amount', money(amount, 'Укажите сумму')]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => shiftApi.addCashMovement({ kind, amount: amount ?? 0, comment: comment.trim() }), {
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

export function ConfirmShiftSheet({ row, onClose, onDone }: { row: ShiftListRow; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [cash, setCash] = useState<number | null>(row.cashActual);
  const [note, setNote] = useState(row.note);
  async function submit() {
    const r = await run(() => shiftApi.confirmShift(row.id, { cashActual: cash ?? undefined, note }), { success: 'Смена подтверждена' });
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
export function BarRevisionView({ rows, shortage }: { rows: BarRevisionRow[] | null | undefined; shortage: number | null | undefined }) {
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
export function BreakdownTable({ title, rows }: { title: string; rows: ShiftBreakdownRow[] }) {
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
export function ShiftReport({ s }: { s: ShiftSummary }) {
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
export function ShiftReportSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const q = usePolling(() => shiftApi.getShift<ShiftSummary>(id), 0, [id]);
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
