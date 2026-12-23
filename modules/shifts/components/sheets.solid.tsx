import { createSignal, For, Show, untrack } from 'solid-js';
import { createStore } from 'solid-js/store';
import { cn } from '@/lib/utils';
import { formatDateTime, formatUZS, kgText, lineAmount, parseKg, plural } from '@/shared/format';
import { screens } from '@/shared/screens';
import type { ModuleKey } from '@/shared/types';
import { money } from '@/shared/validate';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { useTerms } from '@/solid/shared/industry';
import { useNavigate } from '@/solid/shared/router';
import { ScreenPart } from '@/solid/shared/ScreenPart.solid';
import { Alert, Card, CardTitle, Input, Textarea } from '@/solid/components/ui/parts.solid';
import { Badge, Button, ErrorState, Field, Money, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, cartLine, itemSub, itemTitle, kvGrid, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '@/solid/shared/ui';
import { createCashLines } from '@/core/reports/reports.lines.solid';
import type { BarRevisionRow, ShiftListRow, ShiftSummary } from '../shifts.types';
import { RECOUNT_LIMIT } from '../shifts.recount';
import { HANDOVER_TOPICS } from './OpenShiftSheet.solid';
import { Checklist, HandoverNote } from './ShiftHandover.solid';
import { rpc } from '@/shared/rpc';
import { MONEY_TOPICS } from '@/shared/live.topics';

export function Diff(props: { value: number | null }) {
  return (
    <Show when={props.value !== null} fallback={<span class="text-muted-foreground">—</span>}>
      <Show
        when={props.value !== 0}
        fallback={
          <Badge tone="success" icon="check">
            сходится
          </Badge>
        }
      >
        <Show when={props.value! < 0} fallback={<Badge tone="warning">излишек {formatUZS(props.value!)}</Badge>}>
          <Badge tone="danger">недостача {formatUZS(-props.value!)}</Badge>
        </Show>
      </Show>
    </Show>
  );
}

/** Строку выключенного модуля не показываем — если только по ней уже есть деньги (старые данные) */
export function createModuleLine() {
  const { hasModule } = useAuth();
  return (m: ModuleKey, value: number) => hasModule(m) || value !== 0;
}

/** Движение наличных в кассе смены — из чего складывается ожидаемая сумма */
export function CashBlock(props: { s: ShiftSummary }) {
  const show = createModuleLine();
  const cash = createCashLines();
  const s = () => props.s;
  return (
    <Card class="border-l-[3px] border-l-money-in">
      <CardTitle>
        <Icon name="cash" size={20} /> Наличные в кассе
      </CardTitle>
      <div class={lineStack}>
        <div {...lineRow()}>
          <span class={lineLabel}>На начало смены</span>
          <span class={lineValue}>{formatUZS(s().cashStart)}</span>
        </div>
        <For each={cash().visible(s().cash)}>
          {(l) => (
            <div {...lineRow('sub')}>
              <span class={lineLabel}>+ {l.cashLabel ?? l.label}</span>
              <span class={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(cash().value(s().cash, l))}</span>
            </div>
          )}
        </For>
        <Show when={show('debts', s().cash.debtRepayments)}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>+ Погашения долгов</span>
            <span class={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s().cash.debtRepayments)}</span>
          </div>
        </Show>
        <Show when={s().cash.refunds !== 0}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>− Возвраты клиентам</span>
            <span class={cn(lineValue, 'text-money-out print:text-black')}>{formatUZS(s().cash.refunds)}</span>
          </div>
        </Show>
        <Show when={show('expenses', s().cash.expenses)}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>− Расходы наличными</span>
            <span class={lineValue}>
              <Money value={-s().cash.expenses} tone="out" />
            </span>
          </div>
        </Show>
        <Show when={s().withdrawals > 0}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>− Инкассация</span>
            <span class={lineValue}>
              <Money value={-s().withdrawals} tone="out" />
            </span>
          </div>
        </Show>
        <Show when={s().deposits > 0}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>+ Внесение</span>
            <span class={cn(lineValue, 'text-money-in print:text-black')}>{formatUZS(s().deposits)}</span>
          </div>
        </Show>
        <div {...lineRow('total')}>
          <span class={lineLabel}>Должно быть в кассе</span>
          <span class={lineValue}>{formatUZS(s().expectedCash)}</span>
        </div>
      </div>
    </Card>
  );
}

/**
 * Сдать смену. Смена — живая: продажа или оплата на другой кассе, пока окно открыто,
 * меняют «Наличных должно быть», расхождение и список товара на баре; уже вписанные количества остаются.
 */
export function CloseShiftSheet(props: { s: ShiftSummary; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const navigate = useNavigate();
  const { hasModule } = useAuth();
  const t = useTerms();
  const s = () => props.s;
  const [cash, setCash] = createSignal<number | null>(null);
  const [note, setNote] = createSignal('');
  const [handoverNote, setHandoverNote] = createSignal('');
  const [done, setDone] = createSignal<string[]>([]);
  const handover = createLiveQuery({ queryKey: ['shifts.handover'], fetch: () => rpc.shifts.handover(), topics: HANDOVER_TOPICS });
  const diff = () => (cash() === null ? null : cash()! - s().expectedCash);
  // Модуль может запретить сдачу: идут сессии — сначала закрыть их
  const block = () => screens().map((x) => x.shift?.closeBlock?.(s())).find(Boolean) ?? null;
  // Ревизия бара: пересчитать, сколько каждого товара осталось на баре
  const goods = () => (hasModule('bar') ? (s().barExpected ?? []) : []);
  // Магазин с сотнями товаров при сдаче не пересчитывают — для него «Ревизия»
  const barItems = () => (goods().length <= RECOUNT_LIMIT ? goods() : []);
  const [counts, setCounts] = createStore<Record<number, string>>({});
  // На вес — в поле килограммы строкой, в расчётах граммы
  const factOf = (b: { byWeight?: boolean }, v: string) => (b.byWeight ? (parseKg(v) ?? 0) : Number(v));
  const filled = (id: number) => counts[id] !== undefined && counts[id] !== '';
  const uncounted = () => barItems().filter((b) => !filled(b.productId)).length;
  const shortage = () => barItems().reduce((sum, b) => (filled(b.productId) ? sum + lineAmount(b.price, b.expected - factOf(b, counts[b.productId]), b.byWeight) : sum), 0);
  const form = useFormError(() => [
    ['cashActual', money(cash(), 'Пересчитайте кассу и укажите наличные по факту — можно 0', 0)],
    ['barCount', uncounted() > 0 && `Пересчитайте бар: осталось ${uncounted()} ${plural(uncounted(), 'товар', 'товара', 'товаров')}`],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const barCount = barItems().length ? barItems().map((b) => ({ productId: b.productId, actual: factOf(b, counts[b.productId]) })) : undefined;
    const r = await run(() => rpc.shifts.close({ cashActual: cash() ?? 0, note: note().trim(), handoverNote: handoverNote().trim(), checklist: done(), barCount }), {
      success: 'Смена сдана',
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title="Закрыть смену"
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Сдать смену" tone="danger" onPrimary={submit} loading={pending()} disabled={!!block()} />}
    >
      <Show when={block()}>
        {(b) => (
          <Alert variant="danger">
            <Icon name="alert" size={20} />
            <span class="min-w-0 flex-1">{b().text}</span>
            <Button tone="secondary" size="sm" onClick={() => navigate(b().to)}>
              {b().button}
            </Button>
          </Alert>
        )}
      </Show>
      <div class={lineStack}>
        <div {...lineRow()}>
          <span class={lineLabel}>Выручка смены</span>
          <span class={lineValue}>{formatUZS(s().revenue)}</span>
        </div>
        <div {...lineRow()}>
          <span class={lineLabel}>Карта / терминал</span>
          <span class={cn(lineValue, 'text-money-card print:text-black')}>{formatUZS(s().card.totalIn)}</span>
        </div>
        <div {...lineRow()}>
          <span class={lineLabel}>Выдано в долг</span>
          <span class={cn(lineValue, 'text-money-debt print:text-black')}>{formatUZS(s().debtsIssued)}</span>
        </div>
        <div {...lineRow('total')}>
          <span class={lineLabel}>Наличных должно быть</span>
          <span class={lineValue}>{formatUZS(s().expectedCash)}</span>
        </div>
      </div>
      <Field label="Наличные по факту * — пересчитайте кассу" error={form.of('cashActual')}>
        <MoneyInput value={cash()} onChange={setCash} />
      </Field>
      <Show when={diff() !== null}>
        <div class="flex items-center justify-between gap-2">
          <span class="text-muted-foreground">Расхождение</span>
          <Diff value={diff()} />
        </div>
      </Show>
      <Show when={barItems().length > 0}>
        <Field label={`${t().revision} * — сколько осталось по факту`} error={form.of('barCount')} hint="Как сверка наличных, только по товару: пересчитайте товар и впишите, сколько каждого есть на самом деле">
          <div class={lineStack}>
            <For each={barItems()}>
              {(b) => {
                const v = () => counts[b.productId];
                const d = () => (filled(b.productId) ? factOf(b, v()) - b.expected : null);
                const q = (n: number) => (b.byWeight ? `${kgText(n)} кг` : `${n} шт`);
                return (
                  <div class={cartLine}>
                    <div class="min-w-0 flex-1">
                      <div class={itemTitle}>{b.name}</div>
                      <div class={itemSub}>
                        по программе {b.byWeight ? `${kgText(b.expected)} кг` : b.expected}
                        <Show when={d() !== null && d() !== 0}>
                          <b class={d()! < 0 ? 'text-money-out' : 'text-money-in'}>
                            {' '}
                            · {d()! > 0 ? '+' : ''}
                            {q(d()!)} ({formatUZS(lineAmount(b.price, Math.abs(d()!), b.byWeight))})
                          </b>
                        </Show>
                        <Show when={d() === 0}>
                          <span class="text-money-in"> · сходится</span>
                        </Show>
                      </div>
                    </div>
                    <div class="w-[176px] shrink-0 max-[380px]:w-[150px]">
                      <Show
                        when={b.byWeight}
                        fallback={<NumberStepper value={v() ?? ''} onChange={(x) => setCounts(b.productId, x)} min={0} max={100000} label={`По факту: ${b.name}`} />}
                      >
                        <Input
                          type="text"
                          inputmode="decimal"
                          placeholder="кг"
                          value={v() ?? ''}
                          onInput={(e) => {
                            const x = e.currentTarget.value.replace(/[^\d.,]/g, '');
                            if (e.currentTarget.value !== x) e.currentTarget.value = x;
                            setCounts(b.productId, x);
                          }}
                          aria-label={`По факту, кг: ${b.name}`}
                        />
                      </Show>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
          <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
            <Button tone="ghost" size="sm" icon="check" onClick={() => setCounts(
                  // По программе товар ушёл в минус (продали больше, чем приняли): по факту на полке — не меньше нуля
                  Object.fromEntries(barItems().map((b) => [b.productId, b.byWeight ? kgText(Math.max(0, b.expected)) : String(Math.max(0, b.expected))])),
                )}>
              Всё сходится
            </Button>
            <Show when={uncounted() < barItems().length}>
              <span class="text-[14px]">
                <Show
                  when={shortage() !== 0}
                  fallback={<span class="text-money-in">Товар сходится</span>}
                >
                  <Show
                    when={shortage() > 0}
                    fallback={
                      <>
                        Излишек <b class="text-money-in">{formatUZS(-shortage())}</b>
                      </>
                    }
                  >
                    Недостача <b class="text-money-out">{formatUZS(shortage())}</b>
                  </Show>
                </Show>
              </span>
            </Show>
          </div>
        </Field>
      </Show>
      <Show when={goods().length > RECOUNT_LIMIT}>
        <div class="flex flex-wrap items-center justify-between gap-2 text-[14px] text-muted-foreground">
          <span class="min-w-0 flex-1">
            Товаров {goods().length} — при сдаче смены их не пересчитывают. Сверить можно по частям, в любой день.
          </span>
          <Button tone="secondary" size="sm" icon="check" onClick={() => navigate('/stock-count')}>
            Ревизия
          </Button>
        </div>
      </Show>
      <Checklist title="Перед сдачей смены" items={handover.data()?.checklistClose ?? []} done={done()} onChange={setDone} />
      <Field label="Записка следующей смене" hint="Её увидит кассир, который откроет следующую смену: что сломалось, кто обещал вернуться, что докупить">
        <Textarea value={handoverNote()} maxLength={1000} rows={3} onInput={(e) => setHandoverNote(e.currentTarget.value)} placeholder="Например: терминал отключается. Азиз вернётся в 20:00 за сдачей." />
      </Field>
      <Field label="Комментарий для владельца">
        <Input type="text" value={note()} maxLength={500} onInput={(e) => setNote(e.currentTarget.value)} placeholder="Необязательно" />
      </Field>
    </Sheet>
  );
}

/** Инкассация или внесение наличных */
export function CashMoveSheet(props: { onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [kind, setKind] = createSignal<'withdrawal' | 'deposit'>('withdrawal');
  const [amount, setAmount] = createSignal<number | null>(null);
  const [comment, setComment] = createSignal('');
  const form = useFormError(() => [['amount', money(amount(), 'Укажите сумму')]]);
  async function submit() {
    if (!form.valid()) return;
    const k = kind();
    const r = await run(() => rpc.shifts.cashMovement({ kind: k, amount: amount() ?? 0, comment: comment().trim() }), {
      success: k === 'withdrawal' ? 'Инкассация записана' : 'Внесение записано',
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet title="Движение наличных" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Записать" onPrimary={submit} loading={pending()} />}>
      <Segmented
        block
        value={kind()}
        onChange={setKind}
        options={[
          { value: 'withdrawal', label: 'Изъятие (инкассация)' },
          { value: 'deposit', label: 'Внесение' },
        ]}
      />
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} autofocus />
      </Field>
      <Field label="Комментарий">
        <Input type="text" value={comment()} maxLength={200} onInput={(e) => setComment(e.currentTarget.value)} placeholder="Кто забрал / зачем" />
      </Field>
    </Sheet>
  );
}

/** Подтвердить сданную смену: проверить кассу, при нужде исправить наличные */
export function ConfirmShiftSheet(props: { row: ShiftListRow; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const row = () => props.row;
  const [cash, setCash] = createSignal<number | null>(untrack(() => props.row.cashActual));
  const [note, setNote] = createSignal(untrack(() => props.row.note));
  async function submit() {
    const r = await run(() => rpc.shifts.confirm({ id: row().id, cashActual: cash() ?? undefined, note: note() }), { success: 'Смена подтверждена' });
    if (r) props.onDone();
  }
  return (
    <Sheet title={`Смена #${row().id}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Подтвердить" tone="success" onPrimary={submit} loading={pending()} />}>
      <dl class={kvGrid}>
        <dt>Открыта</dt>
        <dd>
          {formatDateTime(row().openedAt)} · {row().openedBy ?? '—'}
        </dd>
        <dt>Закрыта</dt>
        <dd>
          {formatDateTime(row().closedAt)} · {row().closedBy ?? '—'}
        </dd>
        <dt>Выручка</dt>
        <dd>{formatUZS(row().revenue)}</dd>
        <dt>Наличных по программе</dt>
        <dd>{formatUZS(row().cashExpected)}</dd>
        <dt>Карта</dt>
        <dd>{formatUZS(row().cardExpected)}</dd>
        <Show when={row().checklist.open.length + row().checklist.close.length > 0}>
          <dt>Чек-лист</dt>
          <dd>
            открытие {row().checklist.open.length} · закрытие {row().checklist.close.length} отмечено
          </dd>
        </Show>
      </dl>
      <Show when={row().handoverNote}>
        <HandoverNote note={{ shiftId: row().id, text: row().handoverNote, by: row().closedBy, closedAt: row().closedAt }} title="Записка следующей смене" />
      </Show>
      <BarRevisionView rows={row().barRevision} shortage={row().barShortage} />
      <Field label="Наличные по факту" hint="Исправление попадёт в аудит">
        <MoneyInput value={cash()} onChange={setCash} />
      </Field>
      <div class="flex items-center justify-between gap-2">
        <span class="text-muted-foreground">Расхождение</span>
        <Diff value={cash() === null ? null : cash()! - row().cashExpected} />
      </div>
      <Field label="Комментарий">
        <Input type="text" value={note()} maxLength={500} onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

/** Итог ревизии бара за смену: что не сошлось и недостача в деньгах */
export function BarRevisionView(props: { rows: BarRevisionRow[] | null | undefined; shortage: number | null | undefined }) {
  const t = useTerms();
  const off = () => (props.rows ?? []).filter((r) => r.actual !== r.expected);
  return (
    <Show when={props.rows && props.rows.length}>
      <div>
        <div class="mb-1 flex items-center justify-between gap-2 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
          <span>{t().revision}</span>
          <Show when={props.shortage} fallback={<span class="text-[14px] tracking-normal text-money-in normal-case">сходится</span>}>
            <b class={cn('text-[14px] tracking-normal normal-case', props.shortage! > 0 ? 'text-money-out' : 'text-money-in')}>
              {props.shortage! > 0 ? `недостача ${formatUZS(props.shortage!)}` : `излишек ${formatUZS(-props.shortage!)}`}
            </b>
          </Show>
        </div>
        <Show when={off().length > 0}>
          <div class={lineStack}>
            <For each={off()}>
              {(r) => (
                <div {...lineRow('sub')}>
                  <span class={lineLabel}>
                    <span>
                      {r.name}
                      <small style={{ display: 'block' }}>
                        по программе {r.byWeight ? `${kgText(r.expected)} кг` : r.expected} · по факту {r.byWeight ? `${kgText(r.actual)} кг` : r.actual}
                      </small>
                    </span>
                  </span>
                  <span class={cn(lineValue, r.actual < r.expected ? 'text-money-out' : 'text-money-in')}>
                    {r.actual - r.expected > 0 ? '+' : ''}
                    {r.byWeight ? `${kgText(r.actual - r.expected)} кг` : r.actual - r.expected}
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Свои отчёты смены модулей (клуб: по точкам и кто открывал время) */
export function ShiftModuleReports(props: { s: ShiftSummary }) {
  const { hasModule } = useAuth();
  return (
    <For each={screens()}>
      {(x) => (
        <Show when={x.shift?.report && x.shift.report.when(props.s, hasModule(x.module as ModuleKey))}>
          <ScreenPart
            load={x.shift!.report!.load}
            props={{
              get s() {
                return props.s;
              },
            }}
          />
        </Show>
      )}
    </For>
  );
}

/** Прошлая смена для кассира и оператора: только просмотр. Подтвердили или исправили кассу в другом окне — видно сразу */
export function ShiftReportSheet(props: { id: number; onClose: () => void }) {
  const q = createLiveQuery({ fetch: () => rpc.shifts.get({ id: props.id }), topics: MONEY_TOPICS });
  return (
    <Sheet title={`Смена #${props.id}`} onClose={props.onClose}>
      <Show when={!q.error()} fallback={<ErrorState message={q.error()} onRetry={q.refresh} />}>
        <Show when={q.data()} fallback={<Skeleton lines={6} />}>
          {(s) => (
            <div class="flex flex-col gap-2.5">
              <dl class={kvGrid}>
                <dt>Открыта</dt>
                <dd>
                  {formatDateTime(s().openedAt)} · {s().openedBy ?? '—'}
                </dd>
                <dt>Закрыта</dt>
                <dd>{s().closedAt ? `${formatDateTime(s().closedAt)} · ${s().closedBy ?? '—'}` : 'ещё открыта'}</dd>
                <dt>Выручка</dt>
                <dd>{formatUZS(s().revenue)}</dd>
                <dt>Наличные</dt>
                <dd>{formatUZS(s().cash.totalIn)}</dd>
                <dt>Карта</dt>
                <dd>{formatUZS(s().card.totalIn)}</dd>
                <Show when={s().discrepancy !== null}>
                  <dt>Касса</dt>
                  <dd>
                    <Diff value={s().discrepancy} />
                  </dd>
                </Show>
              </dl>
              <BarRevisionView rows={s().barRevision} shortage={s().barShortage} />
              <ShiftModuleReports s={s()} />
            </div>
          )}
        </Show>
      </Show>
    </Sheet>
  );
}
