/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { formatDate, formatPhone, formatUZS, methodLabel, todayISO } from '@/shared/format';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Input } from '@/solid/components/ui/parts.solid';
import { Badge, Button, ErrorState, Field, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, formRow, useAction, useFormError } from '@/solid/shared/ui';
import { cn } from '@/lib/utils';
import PaymentPicker from '@/core/payments/components/PaymentPicker.solid';
import { buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '@/core/payments/payments.choice';
import { monthLabel } from '../school.format';
import type { ChargeView, EnrollmentView, StudentCard } from '../school.types';
import { rpc } from '@/shared/rpc';

/**
 * Карточка ученика (как StudentCardSheet.tsx): родитель, группы, начисления по месяцам, оплаты; оплата, уход, возврат.
 * Живые данные: оплата на другой кассе и отметки занятий меняют баланс в открытой карточке сами.
 */
export default function StudentCardSheet(props: { customerId: number; onClose: () => void; onChanged: () => void; onEnroll: (c: { customerId: number; name: string }) => void }) {
  const { can } = useAuth();
  const card = createLiveQuery({ fetch: () => rpc.school.students.card({ id: props.customerId }), topics: ['school'], key: 'enrollmentId' });
  const [edit, setEdit] = createSignal(false);
  const [payFor, setPayFor] = createSignal<EnrollmentView | null>(null);
  const [leaveFor, setLeaveFor] = createSignal<EnrollmentView | null>(null);
  const [refundFor, setRefundFor] = createSignal<EnrollmentView | null>(null);
  const [priceFor, setPriceFor] = createSignal<EnrollmentView | null>(null);
  const [charge, setCharge] = createSignal<ChargeView | null>(null);
  const c = () => card.data();
  const done = (close: () => void) => () => {
    close();
    void card.refresh();
    props.onChanged();
  };

  return (
    <Sheet title={c()?.name ?? 'Ученик'} onClose={props.onClose} wide>
      <Show when={card.error()}>
        <ErrorState message={card.error()} onRetry={card.refresh} />
      </Show>
      <Show when={!c() && !card.error()}>
        <Skeleton lines={6} />
      </Show>
      <Show when={c()}>
        {(cd) => (
          <div class="flex flex-col gap-3">
            <div class="flex flex-wrap items-start gap-2">
              <div class="min-w-0 flex-1 text-[14px]">
                <Show when={cd().phone}>
                  <div>
                    Телефон:{' '}
                    <a class="font-semibold" href={`tel:${cd().phone}`}>
                      {formatPhone(cd().phone)}
                    </a>
                  </div>
                </Show>
                <Show when={cd().parentName || cd().parentPhone}>
                  <div>
                    Родитель: {cd().parentName}{' '}
                    <Show when={cd().parentPhone}>
                      <a class="font-semibold" href={`tel:${cd().parentPhone}`}>
                        {formatPhone(cd().parentPhone)}
                      </a>
                    </Show>
                  </div>
                </Show>
                <Show when={cd().note}>
                  <div class="text-muted-foreground">{cd().note}</div>
                </Show>
              </div>
              <div class="text-right">
                <div class="text-[12px] text-muted-foreground">{cd().balance < 0 ? 'Долг' : cd().balance > 0 ? 'Переплата' : 'Баланс'}</div>
                <div class={cn('font-mono text-[20px] font-bold tabular-nums', cd().balance < 0 ? 'text-money-out' : cd().balance > 0 ? 'text-money-in' : '')}>{formatUZS(Math.abs(cd().balance))}</div>
              </div>
            </div>
            <Show when={can('school.manage')}>
              <div class="flex flex-wrap gap-1.5">
                <Button size="sm" icon="plus" onClick={() => props.onEnroll({ customerId: cd().customerId, name: cd().name })}>
                  В другую группу
                </Button>
                <Button size="sm" icon="edit" onClick={() => setEdit(true)}>
                  Данные ученика
                </Button>
              </div>
            </Show>

            <For each={cd().enrollments}>
              {(e) => (
                <section class={cn('flex flex-col gap-2 rounded-lg border border-border p-3', e.leftOn && 'opacity-80')}>
                  <div class="flex items-start gap-2">
                    <div class="min-w-0 flex-1">
                      <div class="font-bold">{e.groupName}</div>
                      <div class="text-[13px] text-muted-foreground">
                        {e.courseName} · с {formatDate(e.joinedOn)}
                        {e.leftOn ? ` по ${formatDate(e.leftOn)}` : ''} · {formatUZS(e.monthlyPrice)}/мес
                      </div>
                      <div class="text-[12.5px] text-muted-foreground">
                        Посещаемость: пришёл {e.attendance.present + e.attendance.late}, не пришёл {e.attendance.absent}
                        {e.attendance.excused ? `, уваж. ${e.attendance.excused}` : ''}
                      </div>
                    </div>
                    <Show when={e.leftOn}>
                      <Badge>Ушёл</Badge>
                    </Show>
                    <b class={cn('tabular-nums', e.balance < 0 ? 'text-money-out' : e.balance > 0 ? 'text-money-in' : '')}>{e.balance < 0 ? `−${formatUZS(-e.balance)}` : formatUZS(e.balance)}</b>
                  </div>
                  <div class="flex flex-wrap gap-1.5">
                    <Show when={can('school.pay')}>
                      <Button size="sm" tone="primary" icon="cash" onClick={() => setPayFor(e)}>
                        Оплата
                      </Button>
                    </Show>
                    <Show when={can('school.manage') && !e.leftOn}>
                      <Button size="sm" onClick={() => setPriceFor(e)}>
                        Цена
                      </Button>
                      <Button size="sm" tone="ghost" onClick={() => setLeaveFor(e)}>
                        Ушёл из группы
                      </Button>
                    </Show>
                    <Show when={can('school.refund') && e.balance > 0}>
                      <Button size="sm" tone="ghost" onClick={() => setRefundFor(e)}>
                        Вернуть {formatUZS(e.balance)}
                      </Button>
                    </Show>
                  </div>
                  <div class="grid gap-3 md:grid-cols-2">
                    <div>
                      <div class="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Начислено</div>
                      <Show when={!e.charges.length}>
                        <div class="text-[13px] text-muted-foreground">Пока ничего</div>
                      </Show>
                      <For each={e.charges}>
                        {(ch) => (
                          <div class="flex items-baseline gap-2 border-b border-border py-1 text-[13.5px] last:border-b-0">
                            <span class="min-w-0 flex-1 capitalize">
                              {monthLabel(ch.month)}
                              <Show when={ch.lessons < ch.totalLessons}>
                                <small class="ml-1 text-muted-foreground normal-case">
                                  {ch.lessons} из {ch.totalLessons} зан.
                                </small>
                              </Show>
                              <Show when={ch.manual}>
                                <small class="block text-muted-foreground normal-case">изменено: {ch.note}</small>
                              </Show>
                            </span>
                            <b class="tabular-nums">{formatUZS(ch.amount)}</b>
                            <Show when={can('school.manage')}>
                              <button type="button" class="text-[12.5px] text-primary" onClick={() => setCharge(ch)}>
                                изменить
                              </button>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                    <div>
                      <div class="mb-1 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Оплачено</div>
                      <Show when={!e.payments.length}>
                        <div class="text-[13px] text-muted-foreground">Оплат ещё не было</div>
                      </Show>
                      <For each={e.payments}>
                        {(p) => (
                          <div class="flex items-baseline gap-2 border-b border-border py-1 text-[13.5px] last:border-b-0">
                            <span class="min-w-0 flex-1">
                              {formatDate(p.at)} · {p.kind === 'refund' ? 'возврат' : methodLabel(p.method)}
                            </span>
                            <b class={cn('tabular-nums', p.amount < 0 && 'text-money-out')}>{formatUZS(p.amount)}</b>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </section>
              )}
            </For>
          </div>
        )}
      </Show>
      <Show when={edit() && c()}>
        <StudentForm card={c()!} onClose={() => setEdit(false)} onDone={done(() => setEdit(false))} />
      </Show>
      <Show when={payFor()}>{(e) => <PaySheet e={e()} onClose={() => setPayFor(null)} onDone={done(() => setPayFor(null))} />}</Show>
      <Show when={leaveFor()}>{(e) => <LeaveSheet e={e()} onClose={() => setLeaveFor(null)} onDone={done(() => setLeaveFor(null))} />}</Show>
      <Show when={refundFor()}>{(e) => <RefundSheet e={e()} onClose={() => setRefundFor(null)} onDone={done(() => setRefundFor(null))} />}</Show>
      <Show when={priceFor()}>{(e) => <PriceSheet e={e()} onClose={() => setPriceFor(null)} onDone={done(() => setPriceFor(null))} />}</Show>
      <Show when={charge()}>{(ch) => <ChargeSheet ch={ch()} onClose={() => setCharge(null)} onDone={done(() => setCharge(null))} />}</Show>
    </Sheet>
  );
}

/** Оплата обучения: по умолчанию — долг, нет долга — цена месяца */
function PaySheet(props: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const e = props.e;
  const [amount, setAmount] = createSignal<number | null>(e.balance < 0 ? -e.balance : e.monthlyPrice);
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const total = () => amount() ?? 0;
  const err = () => (total() > 0 ? choiceError(choice(), total(), false) : 'Укажите сумму');
  const save = () => run(() => rpc.school.enrollments.pay({ id: e.enrollmentId, payments: buildFixedSettlement(choice(), total()).payments }), { success: 'Оплата принята' }).then((r) => r && props.onDone());
  return (
    <Sheet
      title={`Оплата · ${e.groupName}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={`Принять ${formatUZS(total())}`} onPrimary={() => void save()} loading={pending()} disabled={!!err()} />}
    >
      <div class="flex flex-col gap-3">
        <Field label="Сумма" hint={e.balance < 0 ? `Долг ${formatUZS(-e.balance)}. Можно больше — переплата пойдёт в следующие месяцы` : `Цена месяца ${formatUZS(e.monthlyPrice)}`}>
          <MoneyInput value={amount()} onChange={setAmount} autofocus />
        </Field>
        <Show when={total() > 0}>
          <PaymentPicker total={total()} value={choice()} onChange={setChoice} canDebt={false} />
        </Show>
        <Show when={err() && total() > 0}>
          <div class="text-[13px] text-money-out">{err()}</div>
        </Show>
      </div>
    </Sheet>
  );
}

function LeaveSheet(props: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [leftOn, setLeftOn] = createSignal(todayISO());
  const save = () => run(() => rpc.school.enrollments.leave({ id: props.e.enrollmentId, leftOn: leftOn() }), { success: 'Отмечено: ушёл из группы' }).then((r) => r && props.onDone());
  return (
    <Sheet
      title={`Ушёл из группы · ${props.e.groupName}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Отметить" onPrimary={() => void save()} loading={pending()} disabled={!leftOn() || leftOn() < props.e.joinedOn} />}
    >
      <Field label="Последний день" hint="Месяц ухода начислится по доле занятий до этого дня, следующие месяцы — нет. Переплату можно вернуть в карточке">
        <Input type="date" value={leftOn()} onInput={(ev) => setLeftOn(ev.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

function RefundSheet(props: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = createSignal<number | null>(props.e.balance);
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const ok = () => !!amount() && amount()! > 0 && amount()! <= props.e.balance;
  const save = () => {
    const sum = amount();
    if (!sum) return;
    return run(() => rpc.school.enrollments.refund({ id: props.e.enrollmentId, amount: sum, method: method() }), { success: 'Деньги возвращены' }).then((r) => r && props.onDone());
  };
  return (
    <Sheet title="Вернуть переплату" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Вернуть" onPrimary={() => void save()} loading={pending()} disabled={!ok()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Сумма" hint={`Не больше переплаты: ${formatUZS(props.e.balance)}`}>
          <MoneyInput value={amount()} onChange={setAmount} />
        </Field>
        <Segmented
          block
          value={method()}
          onChange={setMethod}
          options={[
            { value: 'cash', label: 'Наличными' },
            { value: 'card', label: 'На карту' },
          ]}
        />
      </div>
    </Sheet>
  );
}

function PriceSheet(props: { e: EnrollmentView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [price, setPrice] = createSignal<number | null>(props.e.monthlyPrice);
  const save = () => run(() => rpc.school.enrollments.save({ id: props.e.enrollmentId, monthlyPrice: price() ?? 0 }), { success: 'Цена изменена' }).then((r) => r && props.onDone());
  return (
    <Sheet
      title={`Цена в месяц · ${props.e.groupName}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={() => void save()} loading={pending()} disabled={price() === null} />}
    >
      <Field label="Цена в месяц" hint="Действует с текущего месяца; прошлые месяцы не меняются">
        <MoneyInput value={price()} onChange={setPrice} />
      </Field>
    </Sheet>
  );
}

function ChargeSheet(props: { ch: ChargeView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const ch = props.ch;
  const [amount, setAmount] = createSignal<number | null>(ch.amount);
  const [note, setNote] = createSignal(ch.manual ? ch.note : '');
  const form = useFormError(() => [['note', !note().trim() && 'Причина — например, «болел две недели»']]);
  const save = () => {
    if (!form.valid()) return;
    void run(() => rpc.school.enrollments.editCharge({ id: ch.id, amount: amount() ?? 0, note: note().trim() }), { success: 'Начисление изменено', onError: form.handle }).then((r) => r && props.onDone());
  };
  return (
    <Sheet title={`Начисление за ${monthLabel(ch.month)}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={save} loading={pending()} disabled={amount() === null} />}>
      <div class="flex flex-col gap-3">
        <Field label="Сумма за месяц" hint={`По расписанию: ${ch.lessons} из ${ch.totalLessons} занятий`}>
          <MoneyInput value={amount()} onChange={setAmount} />
        </Field>
        <Field label="Причина *" error={form.of('note')}>
          <Input value={note()} onInput={(e) => setNote(e.currentTarget.value)} maxLength={200} placeholder="Болел две недели" />
        </Field>
      </div>
    </Sheet>
  );
}

function StudentForm(props: { card: StudentCard; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const card = props.card;
  const [name, setName] = createSignal(card.name);
  const [phone, setPhone] = createSignal(card.phone);
  const [parentName, setParentName] = createSignal(card.parentName);
  const [parentPhone, setParentPhone] = createSignal(card.parentPhone);
  const [note, setNote] = createSignal(card.note);
  const save = () =>
    run(() => rpc.school.students.save({ id: card.customerId, name: name().trim(), phone: phone(), parentName: parentName().trim(), parentPhone: parentPhone(), note: note() }), { success: 'Сохранено' }).then(
      (r) => r && props.onDone(),
    );
  return (
    <Sheet title="Данные ученика" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={() => void save()} loading={pending()} disabled={!name().trim()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Имя *">
          <Input value={name()} onInput={(e) => setName(e.currentTarget.value)} maxLength={100} />
        </Field>
        <Field label="Телефон ученика">
          <Input value={phone()} onInput={(e) => setPhone(e.currentTarget.value)} inputMode="tel" />
        </Field>
        <div class={formRow}>
          <Field label="Родитель">
            <Input value={parentName()} onInput={(e) => setParentName(e.currentTarget.value)} maxLength={100} />
          </Field>
          <Field label="Телефон родителя" hint="На него придут сообщения о пропусках в Telegram">
            <Input value={parentPhone()} onInput={(e) => setParentPhone(e.currentTarget.value)} inputMode="tel" />
          </Field>
        </div>
        <Field label="Заметка">
          <Input value={note()} onInput={(e) => setNote(e.currentTarget.value)} maxLength={500} />
        </Field>
      </div>
    </Sheet>
  );
}
