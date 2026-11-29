import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatDate, formatPhone, formatUZS, methodLabel, todayISO } from '../../../shared/format';
import { Badge, Button, ErrorState, Field, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, formRow, useAction, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { PaymentPicker, buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '../../../core/payments';
import { monthLabel } from '../school.format';
import type { ChargeView, EnrollmentView, StudentCard } from '../school.types';
import * as schoolApi from '../school.api';

/** Карточка ученика: родитель, группы, начисления по месяцам, оплаты; оплата, уход, возврат */
export default function StudentCardSheet({ customerId, onClose, onChanged, onEnroll }: { customerId: number; onClose: () => void; onChanged: () => void; onEnroll: (c: { customerId: number; name: string }) => void }) {
  const { can } = useAuth();
  const card = usePolling(() => schoolApi.studentCard<StudentCard>(customerId), 0, [customerId]);
  const [edit, setEdit] = useState(false);
  const [payFor, setPayFor] = useState<EnrollmentView | null>(null);
  const [leaveFor, setLeaveFor] = useState<EnrollmentView | null>(null);
  const [refundFor, setRefundFor] = useState<EnrollmentView | null>(null);
  const [priceFor, setPriceFor] = useState<EnrollmentView | null>(null);
  const [charge, setCharge] = useState<ChargeView | null>(null);
  const c = card.data;
  const done = (close: () => void) => () => {
    close();
    card.refresh();
    onChanged();
  };

  return (
    <Sheet title={c?.name ?? 'Ученик'} onClose={onClose} wide>
      {card.error && <ErrorState message={card.error} onRetry={card.refresh} />}
      {!c && !card.error && <Skeleton lines={6} />}
      {c && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1 text-[14px]">
              {c.phone && <div>Телефон: <a className="font-semibold" href={`tel:${c.phone}`}>{formatPhone(c.phone)}</a></div>}
              {(c.parentName || c.parentPhone) && (
                <div>
                  Родитель: {c.parentName}{' '}
                  {c.parentPhone && <a className="font-semibold" href={`tel:${c.parentPhone}`}>{formatPhone(c.parentPhone)}</a>}
                </div>
              )}
              {c.note && <div className="text-muted-foreground">{c.note}</div>}
            </div>
            <div className="text-right">
              <div className="text-[12px] text-muted-foreground">{c.balance < 0 ? 'Долг' : c.balance > 0 ? 'Переплата' : 'Баланс'}</div>
              <div className={cn('font-mono text-[20px] font-bold tabular-nums', c.balance < 0 ? 'text-money-out' : c.balance > 0 ? 'text-money-in' : '')}>{formatUZS(Math.abs(c.balance))}</div>
            </div>
          </div>
          {can('school.manage') && (
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" icon="plus" onClick={() => onEnroll({ customerId: c.customerId, name: c.name })}>В другую группу</Button>
              <Button size="sm" icon="edit" onClick={() => setEdit(true)}>Данные ученика</Button>
            </div>
          )}

          {c.enrollments.map((e) => (
            <section key={e.enrollmentId} className={cn('flex flex-col gap-2 rounded-lg border border-border p-3', e.leftOn && 'opacity-80')}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-bold">{e.groupName}</div>
                  <div className="text-[13px] text-muted-foreground">
                    {e.courseName} · с {formatDate(e.joinedOn)}{e.leftOn ? ` по ${formatDate(e.leftOn)}` : ''} · {formatUZS(e.monthlyPrice)}/мес
                  </div>
                  <div className="text-[12.5px] text-muted-foreground">
                    Посещаемость: пришёл {e.attendance.present + e.attendance.late}, не пришёл {e.attendance.absent}{e.attendance.excused ? `, уваж. ${e.attendance.excused}` : ''}
                  </div>
                </div>
                {e.leftOn ? <Badge>Ушёл</Badge> : null}
                <b className={cn('tabular-nums', e.balance < 0 ? 'text-money-out' : e.balance > 0 ? 'text-money-in' : '')}>{e.balance < 0 ? `−${formatUZS(-e.balance)}` : formatUZS(e.balance)}</b>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {can('school.pay') && <Button size="sm" tone="primary" icon="cash" onClick={() => setPayFor(e)}>Оплата</Button>}
                {can('school.manage') && !e.leftOn && <Button size="sm" onClick={() => setPriceFor(e)}>Цена</Button>}
                {can('school.manage') && !e.leftOn && <Button size="sm" tone="ghost" onClick={() => setLeaveFor(e)}>Ушёл из группы</Button>}
                {can('school.refund') && e.balance > 0 && <Button size="sm" tone="ghost" onClick={() => setRefundFor(e)}>Вернуть {formatUZS(e.balance)}</Button>}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <div className="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Начислено</div>
                  {!e.charges.length && <div className="text-[13px] text-muted-foreground">Пока ничего</div>}
                  {e.charges.map((ch) => (
                    <div key={ch.id} className="flex items-baseline gap-2 border-b border-border py-1 text-[13.5px] last:border-b-0">
                      <span className="min-w-0 flex-1 capitalize">
                        {monthLabel(ch.month)}
                        {ch.lessons < ch.totalLessons && <small className="ml-1 text-muted-foreground normal-case">{ch.lessons} из {ch.totalLessons} зан.</small>}
                        {ch.manual && <small className="block text-muted-foreground normal-case">изменено: {ch.note}</small>}
                      </span>
                      <b className="tabular-nums">{formatUZS(ch.amount)}</b>
                      {can('school.manage') && <button type="button" className="text-[12.5px] text-primary" onClick={() => setCharge(ch)}>изменить</button>}
                    </div>
                  ))}
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Оплачено</div>
                  {!e.payments.length && <div className="text-[13px] text-muted-foreground">Оплат ещё не было</div>}
                  {e.payments.map((p) => (
                    <div key={p.id} className="flex items-baseline gap-2 border-b border-border py-1 text-[13.5px] last:border-b-0">
                      <span className="min-w-0 flex-1">{formatDate(p.at)} · {p.kind === 'refund' ? 'возврат' : methodLabel(p.method)}</span>
                      <b className={cn('tabular-nums', p.amount < 0 && 'text-money-out')}>{formatUZS(p.amount)}</b>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
      {edit && c && <StudentForm card={c} onClose={() => setEdit(false)} onDone={done(() => setEdit(false))} />}
      {payFor && <PaySheet e={payFor} onClose={() => setPayFor(null)} onDone={done(() => setPayFor(null))} />}
      {leaveFor && <LeaveSheet e={leaveFor} onClose={() => setLeaveFor(null)} onDone={done(() => setLeaveFor(null))} />}
      {refundFor && <RefundSheet e={refundFor} onClose={() => setRefundFor(null)} onDone={done(() => setRefundFor(null))} />}
      {priceFor && <PriceSheet e={priceFor} onClose={() => setPriceFor(null)} onDone={done(() => setPriceFor(null))} />}
      {charge && <ChargeSheet ch={charge} onClose={() => setCharge(null)} onDone={done(() => setCharge(null))} />}
    </Sheet>
  );
}

/** Оплата обучения: по умолчанию — долг, нет долга — цена месяца */
function PaySheet({ e, onClose, onDone }: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(e.balance < 0 ? -e.balance : e.monthlyPrice);
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const total = amount ?? 0;
  const err = total > 0 ? choiceError(choice, total, false) : 'Укажите сумму';
  const save = () => run(() => schoolApi.pay(e.enrollmentId, { payments: buildFixedSettlement(choice, total).payments }), { success: 'Оплата принята' }).then((r) => r && onDone());
  return (
    <Sheet title={`Оплата · ${e.groupName}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={`Принять ${formatUZS(total)}`} onPrimary={save} loading={pending} disabled={!!err} />}>
      <div className="flex flex-col gap-3">
        <Field label="Сумма" hint={e.balance < 0 ? `Долг ${formatUZS(-e.balance)}. Можно больше — переплата пойдёт в следующие месяцы` : `Цена месяца ${formatUZS(e.monthlyPrice)}`}>
          <MoneyInput value={amount} onChange={setAmount} autoFocus />
        </Field>
        {total > 0 && <PaymentPicker total={total} value={choice} onChange={setChoice} canDebt={false} />}
        {err && total > 0 && <div className="text-[13px] text-money-out">{err}</div>}
      </div>
    </Sheet>
  );
}

function LeaveSheet({ e, onClose, onDone }: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [leftOn, setLeftOn] = useState(todayISO());
  const save = () => run(() => schoolApi.leave(e.enrollmentId, leftOn), { success: 'Отмечено: ушёл из группы' }).then((r) => r && onDone());
  return (
    <Sheet title={`Ушёл из группы · ${e.groupName}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Отметить" onPrimary={save} loading={pending} disabled={!leftOn || leftOn < e.joinedOn} />}>
      <Field label="Последний день" hint="Месяц ухода начислится по доле занятий до этого дня, следующие месяцы — нет. Переплату можно вернуть в карточке">
        <Input type="date" value={leftOn} onChange={(ev) => setLeftOn(ev.target.value)} />
      </Field>
    </Sheet>
  );
}

function RefundSheet({ e, onClose, onDone }: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(e.balance);
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const ok = !!amount && amount > 0 && amount <= e.balance;
  const save = () => run(() => schoolApi.refund(e.enrollmentId, { amount, method }), { success: 'Деньги возвращены' }).then((r) => r && onDone());
  return (
    <Sheet title="Вернуть переплату" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Вернуть" onPrimary={save} loading={pending} disabled={!ok} />}>
      <div className="flex flex-col gap-3">
        <Field label="Сумма" hint={`Не больше переплаты: ${formatUZS(e.balance)}`}><MoneyInput value={amount} onChange={setAmount} /></Field>
        <Segmented block value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Наличными' }, { value: 'card', label: 'На карту' }]} />
      </div>
    </Sheet>
  );
}

function PriceSheet({ e, onClose, onDone }: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [price, setPrice] = useState<number | null>(e.monthlyPrice);
  const save = () => run(() => schoolApi.saveEnrollment(e.enrollmentId, { monthlyPrice: price ?? 0 }), { success: 'Цена изменена' }).then((r) => r && onDone());
  return (
    <Sheet title={`Цена в месяц · ${e.groupName}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} disabled={price === null} />}>
      <Field label="Цена в месяц" hint="Действует с текущего месяца; прошлые месяцы не меняются">
        <MoneyInput value={price} onChange={setPrice} />
      </Field>
    </Sheet>
  );
}

function ChargeSheet({ ch, onClose, onDone }: { ch: ChargeView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(ch.amount);
  const [note, setNote] = useState(ch.manual ? ch.note : '');
  const form = useFormError([['note', !note.trim() && 'Причина — например, «болел две недели»']]);
  const save = () => {
    if (!form.valid()) return;
    run(() => schoolApi.saveCharge(ch.id, { amount: amount ?? 0, note: note.trim() }), { success: 'Начисление изменено', onError: form.handle }).then((r) => r && onDone());
  };
  return (
    <Sheet title={`Начисление за ${monthLabel(ch.month)}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} disabled={amount === null} />}>
      <div className="flex flex-col gap-3">
        <Field label="Сумма за месяц" hint={`По расписанию: ${ch.lessons} из ${ch.totalLessons} занятий`}><MoneyInput value={amount} onChange={setAmount} /></Field>
        <Field label="Причина *" error={form.of('note')}><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Болел две недели" /></Field>
      </div>
    </Sheet>
  );
}

function StudentForm({ card, onClose, onDone }: { card: StudentCard; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(card.name);
  const [phone, setPhone] = useState(card.phone);
  const [parentName, setParentName] = useState(card.parentName);
  const [parentPhone, setParentPhone] = useState(card.parentPhone);
  const [note, setNote] = useState(card.note);
  const save = () => run(() => schoolApi.saveStudent(card.customerId, { name: name.trim(), phone, parentName: parentName.trim(), parentPhone, note }), { success: 'Сохранено' }).then((r) => r && onDone());
  return (
    <Sheet title="Данные ученика" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} disabled={!name.trim()} />}>
      <div className="flex flex-col gap-3">
        <Field label="Имя *"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
        <Field label="Телефон ученика"><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
        <div className={formRow}>
          <Field label="Родитель"><Input value={parentName} onChange={(e) => setParentName(e.target.value)} maxLength={100} /></Field>
          <Field label="Телефон родителя" hint="На него придут сообщения о пропусках в Telegram"><Input value={parentPhone} onChange={(e) => setParentPhone(e.target.value)} inputMode="tel" /></Field>
        </div>
        <Field label="Заметка"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
      </div>
    </Sheet>
  );
}
