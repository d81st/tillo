import { createSignal, For, Show } from 'solid-js';
import { CAR_MODELS, detectPlateKind, ownerNameError, plateError } from './valuation/index';
import { formatDate, formatPhone, formatUZS, todayISO } from '@/shared/format';
import CustomerPicker from '@/core/customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '@/core/customers/customers.value';
import FileGallery from '@/core/files/components/FileGallery.solid';
import NumberSeqField from '@/core/numbering/components/NumberSeqField.solid';
import PaymentPicker from '@/core/payments/components/PaymentPicker.solid';
import { buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '@/core/payments/payments.choice';
import { useAuth } from '@/solid/shared/auth';
import { createDebounced, createLiveQuery } from '@/solid/shared/hooks';
import { Link } from '@/solid/shared/Link.solid';
import { useNavigate } from '@/solid/shared/router';
import { usePageRefresh } from '@/solid/shared/summary';
import { Input, NativeSelect, Textarea } from '@/solid/components/ui/parts.solid';
import { Busy, Badge, Button, Chips, EmptyState, ErrorState, Field, MoneyInput, Menu, SearchBox, Sheet, SheetActions, Skeleton, Toolbar, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError, type MenuItem } from '@/solid/shared/ui';
import { OwnerNameField, PlateField, VinField } from './case/fields.solid';
import ExpertsSheet from './ExpertsSheet.solid';
import { EXPERTISE_STATUS_LABELS, EXPERT_STATUSES, type ExpertiseCase, type ExpertiseStatus } from './expertise.types';
import { rpc } from '@/shared/rpc';

const TONES: Record<ExpertiseStatus, 'info' | 'warning' | 'accent' | 'success' | 'neutral'> = { new: 'info', inspection: 'warning', in_work: 'warning', ready: 'accent', issued: 'success', cancelled: 'neutral' };
const STATUS_OPTIONS = [{ value: '' as ExpertiseStatus | '', label: 'Все' }, ...(Object.keys(EXPERTISE_STATUS_LABELS) as ExpertiseStatus[]).map((s) => ({ value: s as ExpertiseStatus | '', label: EXPERTISE_STATUS_LABELS[s] }))];

/**
 * Автоэкспертиза: дела офиса — автомобиль, клиент, эксперт, статус и оплата заключения в общую кассу.
 * Эксперт видит только свои дела и отмечает ход работы; деньги — у офиса.
 * Живые данные (тема expertise): новое дело, статус от эксперта, оплата и заполненность заключения появляются сами.
 */
export default function ExpertisePage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const manage = () => can('expertise.manage');
  const payRight = () => can('expertise.pay');
  const [status, setStatus] = createSignal<ExpertiseStatus | ''>('');
  const [search, setSearch] = createSignal('');
  const q = createDebounced(search, 300);
  const data = createLiveQuery({
    source: () => [status(), q()] as const,
    fetch: ([s, text]) => rpc.expertise.cases.list({ status: s || undefined, q: text || undefined }),
    topics: ['expertise', 'payments'],
  });
  usePageRefresh(() => data.refresh());
  const [edit, setEdit] = createSignal<ExpertiseCase | 'new' | null>(null);
  const [payFor, setPayFor] = createSignal<ExpertiseCase | null>(null);
  const [filesFor, setFilesFor] = createSignal<ExpertiseCase | null>(null);
  const { run } = useAction();

  const change = async (c: ExpertiseCase, s: ExpertiseStatus) => {
    const r = await run(() => rpc.expertise.cases.setStatus({ id: c.id, status: s }), { success: `${c.carModel}: ${EXPERTISE_STATUS_LABELS[s].toLowerCase()}` });
    if (r) void data.refresh();
  };
  const menu = (c: ExpertiseCase): MenuItem[] => {
    const photos: MenuItem = { label: 'Фото и документы', icon: 'camera', onClick: () => setFilesFor(c) };
    const open: MenuItem = { label: 'Заключение', icon: 'scan', onClick: () => navigate(`/expertise/${c.id}`) };
    if (c.status === 'issued' || c.status === 'cancelled') return [open, photos, ...(manage() ? [{ label: 'Данные дела', icon: 'info' as const, onClick: () => setEdit(c) }] : [])];
    const steps: Array<[ExpertiseStatus, MenuItem['icon']]> = [
      ['inspection', 'eye'],
      ['in_work', 'edit'],
      ['ready', 'check'],
    ];
    return [
      open,
      photos,
      ...(manage() ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => setEdit(c) }] : []),
      ...steps.filter(([s]) => s !== c.status && (manage() || EXPERT_STATUSES.includes(s))).map(([s, icon]) => ({ label: EXPERTISE_STATUS_LABELS[s], icon, onClick: () => void change(c, s) })),
      ...(manage() && c.fee <= c.settled ? [{ label: 'Выдать заключение', icon: 'send' as const, onClick: () => void change(c, 'issued') }] : []),
      ...(manage() && c.settled === 0 ? [{ label: 'Отменить дело', icon: 'close' as const, danger: true, onClick: () => void change(c, 'cancelled') }] : []),
    ];
  };

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={data.refresh}>
        <Show when={manage()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')}>
            Дело
          </Button>
        </Show>
      </Toolbar>
      <Chips scroll value={status()} onChange={setStatus} options={STATUS_OPTIONS} />
      <div class="mt-3">
        <SearchBox value={search()} onInput={(e) => setSearch(e.currentTarget.value)} placeholder="Автомобиль, госномер, VIN, номер дела, клиент" />
      </div>
      <Show when={data.error()}>
        <ErrorState message={data.error()} onRetry={data.refresh} />
      </Show>
      <Busy on={data.changing()}>
        <Show
          when={data.data()}
          fallback={
            <div class="mt-3">
              <Skeleton card lines={4} />
            </div>
          }
        >
          {(d) => (
            <>
              <div class="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground">
                <span>
                  В работе: <b class="text-foreground">{d().open}</b>
                </span>
                <span>
                  Готово к выдаче: <b class="text-foreground">{d().ready}</b>
                </span>
                <Show when={!d().mineOnly}>
                  <span>
                    К оплате: <b class="text-foreground tabular-nums">{formatUZS(d().unpaid)}</b>
                  </span>
                </Show>
              </div>
              <Show when={!d().mineOnly && d().byExpert.length > 0}>
                <details class="mt-1 text-[13px] text-muted-foreground">
                  <summary class="min-h-10 lg:min-h-9 cursor-pointer py-1.5">По экспертам</summary>
                  <div class="flex flex-col gap-0.5 pb-1">
                    <For each={d().byExpert}>
                      {(x) => (
                        <div>
                          <b class="text-foreground">{x.name}</b> — в работе {x.open}, выдано в этом месяце {x.issuedMonth}
                        </div>
                      )}
                    </For>
                  </div>
                </details>
              </Show>
              <div class={cardList}>
                <Show when={d().cases.length > 0} fallback={<EmptyState icon="inbox" title={d().mineOnly ? 'Вам пока не назначено дел' : 'Дел нет'} text={manage() ? 'Примите первое дело кнопкой «+ Дело».' : undefined} />}>
                  <For each={d().cases}>
                    {(c) => {
                      const left = () => c.fee - c.settled;
                      return (
                        <div {...cardItem()}>
                          <div class={itemMain}>
                            <div class={itemTitle}>
                              <Link to={`/expertise/${c.id}`} class="text-inherit no-underline hover:underline">
                                {c.carModel}
                                {c.carYear ? `, ${c.carYear}` : ''}
                                {c.plate ? ` · ${c.plate}` : ''}
                              </Link>
                            </div>
                            <div class={itemSub}>
                              {c.number ? `№ ${c.number} · ` : ''}
                              {c.customerName ? `${c.customerName}${c.customerPhone ? ` · ${formatPhone(c.customerPhone)}` : ''} · ` : ''}
                              {c.purpose ? `${c.purpose} · ` : ''}
                              {formatDate(c.receivedOn)}
                              {c.expertName ? ` · эксперт ${c.expertName}` : ''}
                            </div>
                          </div>
                          <div class={itemSide}>
                            <Show when={!d().mineOnly}>
                              <b class="tabular-nums">{formatUZS(c.fee)}</b>
                            </Show>
                            <div class="flex flex-wrap items-center justify-end gap-1.5">
                              <Badge tone={TONES[c.status]}>{EXPERTISE_STATUS_LABELS[c.status]}</Badge>
                              <Show when={c.missingCount !== undefined}>
                                <Show when={c.missingCount === 0} fallback={<Badge tone="neutral">не заполнено: {c.missingCount}</Badge>}>
                                  <Badge tone="success">заполнено</Badge>
                                </Show>
                              </Show>
                              <Show when={c.editedAfterIssue} fallback={<Show when={c.conclusionIssued}><Badge tone="neutral">заключение скачано</Badge></Show>}>
                                <Badge tone="warning">изменено после скачивания</Badge>
                              </Show>
                              <Show when={!d().mineOnly && c.status !== 'cancelled'}>
                                <Show when={left() > 0} fallback={<Show when={c.fee > 0}><Badge tone="success">оплачено</Badge></Show>}>
                                  <Badge tone="warning">осталось {formatUZS(left())}</Badge>
                                </Show>
                              </Show>
                            </div>
                          </div>
                          <Show when={payRight() && c.status !== 'cancelled' && left() > 0}>
                            <Button size="sm" onClick={() => setPayFor(c)}>
                              Оплата
                            </Button>
                          </Show>
                          <Menu items={menu(c)} />
                        </div>
                      );
                    }}
                  </For>
                </Show>
              </div>
            </>
          )}
        </Show>
      </Busy>
      <Show when={edit()}>
        {(e) => (
          <CaseSheet
            item={e() === 'new' ? null : (e() as ExpertiseCase)}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
      <Show when={filesFor()}>
        {(f) => (
          <Sheet title={`Фото и документы · ${f().carModel}`} onClose={() => setFilesFor(null)} footer={<SheetActions onCancel={() => setFilesFor(null)} cancelText="Закрыть" />}>
            <FileGallery refType="expertise_case" refId={f().id} canEdit={f().status !== 'issued' && f().status !== 'cancelled'} title="Снимки и бумаги по делу" />
          </Sheet>
        )}
      </Show>
      <Show when={payFor()}>
        {(p) => (
          <PaySheet
            item={p()}
            onClose={() => setPayFor(null)}
            onDone={() => {
              setPayFor(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
    </div>
  );
}

const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(/\s+/g, '')));
/** Поле показывает ровно принятое */
const digits = (set: (v: string) => void) => (e: InputEvent & { currentTarget: HTMLInputElement }) => {
  const v = e.currentTarget.value.replace(/\D/g, '');
  if (e.currentTarget.value !== v) e.currentTarget.value = v;
  set(v);
};

/** Новое дело или его данные. Форма заполняется один раз: живые обновления списка не затирают набранное */
function CaseSheet(props: { item: ExpertiseCase | null; onClose: () => void; onDone: () => void }) {
  const item = props.item;
  const { run, pending } = useAction();
  // Список экспертов живой: эксперт, добавленный в окне «Эксперты» или другим человеком, сразу есть в выборе
  const experts = createLiveQuery({ fetch: () => rpc.expertise.experts.list({}), topics: ['expertise', 'users'] });
  const [expertsOpen, setExpertsOpen] = createSignal(false);
  const closed = item?.status === 'issued' || item?.status === 'cancelled';
  const [carModel, setCarModel] = createSignal(item?.carModel ?? '');
  const [carYear, setCarYear] = createSignal(item?.carYear ? String(item.carYear) : '');
  const [plate, setPlate] = createSignal(item?.plate ?? '');
  const [vin, setVin] = createSignal(item?.vin ?? '');
  const [mileage, setMileage] = createSignal(item?.mileage !== null && item?.mileage !== undefined ? String(item.mileage) : '');
  const [ownerName, setOwnerName] = createSignal(item?.ownerName ?? '');
  const [purpose, setPurpose] = createSignal(item?.purpose ?? '');
  const [number, setNumber] = createSignal(item?.number ?? '');
  const [receivedOn, setReceivedOn] = createSignal(item?.receivedOn ?? todayISO());
  // Дата заключения: пусто — день приёма. Номер дела строится по ней
  const [reportedOn, setReportedOn] = createSignal(item?.reportedOn ?? '');
  const numberDate = () => reportedOn() || receivedOn();
  const [expertId, setExpertId] = createSignal(item?.expertId ? String(item.expertId) : '');
  const [fee, setFee] = createSignal<number | null>(item?.fee ?? null);
  const [note, setNote] = createSignal(item?.note ?? '');
  const [customer, setCustomer] = createSignal<CustomerValue>(item?.customerId ? { customerId: item.customerId, customerName: item.customerName ?? '', phone: item.customerPhone ?? '' } : emptyCustomer);
  const year = () => num(carYear());
  const form = useFormError(() => {
    const y = year();
    const p = plate();
    return [
      ['carModel', !carModel().trim() && 'Укажите автомобиль'],
      ['carYear', y !== null && !(y >= 1950 && y <= new Date().getFullYear() + 1) && `Год — от 1950 до ${new Date().getFullYear() + 1}`],
      ['vin', vin().trim() !== '' && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin().trim()) && 'VIN — 17 знаков, латиница и цифры без I, O, Q'],
      ['plate', p.trim() !== '' && plateError(p, detectPlateKind(p)) !== null && plateError(p, detectPlateKind(p))],
      ['ownerName', ownerName().trim() !== '' && ownerNameError(ownerName())],
      ['reportedOn', reportedOn() !== '' && reportedOn() < receivedOn() && 'Дата заключения не может быть раньше даты приёма'],
      ['fee', fee() === null && 'Укажите сумму за заключение (0 — бесплатно)'],
    ];
  });
  async function submit() {
    if (!form.valid()) return;
    const cu = customer();
    const body = {
      carModel: carModel().trim(),
      carYear: year(),
      plate: plate().trim(),
      vin: vin().trim(),
      mileage: num(mileage()),
      ownerName: ownerName().trim(),
      purpose: purpose().trim(),
      number: number().trim(),
      receivedOn: receivedOn(),
      reportedOn: reportedOn() || null,
      expertId: expertId() ? Number(expertId()) : null,
      fee: fee() ?? 0,
      note: note().trim(),
      customerId: cu.customerId,
      customerName: cu.customerName.trim() || undefined,
      phone: cu.phone || undefined,
    };
    const r = await run(() => rpc.expertise.cases.save({ ...body, id: item?.id }), { success: item ? 'Дело изменено' : 'Дело принято', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title={item ? `Дело · ${item.carModel}` : 'Новое дело'}
      onClose={props.onClose}
      locked={pending()}
      footer={closed ? <SheetActions onCancel={props.onClose} cancelText="Закрыть" /> : <SheetActions onCancel={props.onClose} primaryText={item ? 'Сохранить' : 'Принять дело'} onPrimary={() => void submit()} loading={pending()} />}
    >
      <Show when={closed}>
        <div class="text-[14px] text-muted-foreground">Дело закрыто — данные только для просмотра.</div>
      </Show>
      <fieldset disabled={closed} class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <Field label="Автомобиль *" error={form.of('carModel')}>
          <Input type="text" list="exp-models" value={carModel()} maxLength={100} ref={(el) => queueMicrotask(() => el.focus())} placeholder="Chevrolet Malibu" onInput={(e) => setCarModel(e.currentTarget.value)} />
          <datalist id="exp-models">
            <For each={CAR_MODELS}>{(m) => <option value={m} />}</For>
          </datalist>
        </Field>
        <div class={formRow}>
          <Field label="Год" error={form.of('carYear')}>
            <Input type="text" inputMode="numeric" value={carYear()} maxLength={4} placeholder={String(new Date().getFullYear())} onInput={digits(setCarYear)} />
          </Field>
          <PlateField value={plate()} onChange={setPlate} />
        </div>
        <div class={formRow}>
          <VinField value={vin()} onChange={setVin} carYear={year()} />
          <Field label="Пробег, км">
            <Input type="text" inputMode="numeric" value={mileage()} maxLength={7} onInput={digits(setMileage)} />
          </Field>
        </div>
        <CustomerPicker value={customer()} onChange={setCustomer} label="Клиент (заказчик)" error={form.of('customerName')} />
        <OwnerNameField value={ownerName()} onChange={setOwnerName} />
        <div class={formRow}>
          <Field label="Цель экспертизы">
            <Input type="text" value={purpose()} maxLength={120} placeholder="ДТП, оценка, страховая" onInput={(e) => setPurpose(e.currentTarget.value)} />
          </Field>
          <NumberSeqField series="expertise_case" date={numberDate()} value={number()} onChange={setNumber} excludeId={item?.id} isNew={!item} label="Номер дела" />
        </div>
        <div class={formRow}>
          <Field label="Принято">
            <Input type="date" value={receivedOn()} onInput={(e) => setReceivedOn(e.currentTarget.value)} />
          </Field>
          <Field label="Дата заключения" error={form.of('reportedOn')} hint="Пусто — день приёма. По ней строится номер дела">
            <Input type="date" value={reportedOn()} min={receivedOn()} onInput={(e) => setReportedOn(e.currentTarget.value)} />
          </Field>
          <Field label="Эксперт" error={form.of('expertId')} hint={experts.data()?.length === 0 ? 'Список пуст — добавьте эксперта по имени кнопкой ниже' : undefined}>
            <div class="flex flex-col gap-1.5">
              <NativeSelect value={expertId()} onChange={(e) => setExpertId(e.currentTarget.value)}>
                <option value="">Не назначен</option>
                <For each={experts.data() ?? []}>{(x) => <option value={x.id}>{x.name}</option>}</For>
              </NativeSelect>
              <button type="button" class="min-h-10 lg:min-h-9 cursor-pointer self-start text-left text-[13px] text-primary" onClick={() => setExpertsOpen(true)}>
                + Добавить эксперта по имени / список экспертов
              </button>
            </div>
          </Field>
        </div>
        <Field label="Сумма за заключение *" error={form.of('fee')} hint={item && item.settled > 0 ? `Уже оплачено ${formatUZS(item.settled)} — меньше нельзя` : undefined}>
          <MoneyInput value={fee()} onChange={setFee} />
        </Field>
        <Field label="Заметка">
          <Textarea rows={3} value={note()} maxLength={500} onInput={(e) => setNote(e.currentTarget.value)} />
        </Field>
      </fieldset>
      <Show when={expertsOpen()}>
        <ExpertsSheet onClose={() => setExpertsOpen(false)} onChanged={() => void experts.refresh()} onAdded={(e) => setExpertId(String(e.id))} />
      </Show>
    </Sheet>
  );
}

function PaySheet(props: { item: ExpertiseCase; onClose: () => void; onDone: () => void }) {
  const item = props.item;
  const { run, pending } = useAction();
  const left = item.fee - item.settled;
  const [amount, setAmount] = createSignal<number | null>(left);
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const total = () => amount() ?? 0;
  const err = () => (total() <= 0 ? 'Укажите сумму' : total() > left ? `Не больше остатка: ${formatUZS(left)}` : choiceError(choice(), total(), false));
  const save = () => run(() => rpc.expertise.cases.pay({ id: item.id, amount: total(), payments: buildFixedSettlement(choice(), total()).payments }), { success: 'Оплата принята' }).then((r) => r && props.onDone());
  return (
    <Sheet title={`Оплата · ${item.carModel}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={`Принять ${formatUZS(total())}`} onPrimary={() => void save()} loading={pending()} disabled={!!err()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Сумма" hint={`К оплате осталось ${formatUZS(left)}. Можно принять часть — предоплату`}>
          <MoneyInput value={amount()} onChange={setAmount} autofocus />
        </Field>
        <Show when={total() > 0 && total() <= left}>
          <PaymentPicker total={total()} value={choice()} onChange={setChoice} />
        </Show>
        <Show when={err() && total() > 0}>
          <div class="text-[13px] text-money-out">{err()}</div>
        </Show>
      </div>
    </Sheet>
  );
}
