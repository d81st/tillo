import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { useDebounced, usePolling } from '../../shared/hooks';
import { formatDate, formatPhone, formatUZS, todayISO } from '../../shared/format';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, MoneyInput, Menu, SearchBox, Sheet, SheetActions, Skeleton, Toolbar, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError, type MenuItem } from '../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../core/customers';
import { FileGallery } from '../../core/files';
import { NumberSeqField } from '../../core/numbering';
import { OwnerNameField, PlateField, VinField } from './case/idFields';
import ExpertsSheet from './ExpertsSheet';
import { CAR_MODELS, detectPlateKind, ownerNameError, plateError } from '@expertise-valuation';
import { PaymentPicker, buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '../../core/payments';
import { EXPERTISE_STATUS_LABELS, EXPERT_STATUSES, type ExpertiseCase, type ExpertiseExpert, type ExpertiseStatus } from './expertise.types';
import * as expertiseApi from './expertise.api';

const TONES: Record<ExpertiseStatus, 'info' | 'warning' | 'accent' | 'success' | 'neutral'> = { new: 'info', inspection: 'warning', in_work: 'warning', ready: 'accent', issued: 'success', cancelled: 'neutral' };

/**
 * Автоэкспертиза: дела офиса — автомобиль, клиент, эксперт, статус и оплата заключения в общую кассу.
 * Эксперт видит только свои дела и отмечает ход работы; деньги — у офиса.
 */
export default function ExpertisePage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const manage = can('expertise.manage');
  const payRight = can('expertise.pay');
  const [status, setStatus] = useState<ExpertiseStatus | ''>('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 300);
  const data = usePolling(() => expertiseApi.list(status || undefined, q || undefined), 0, [status, q]);
  const [edit, setEdit] = useState<ExpertiseCase | 'new' | null>(null);
  const [payFor, setPayFor] = useState<ExpertiseCase | null>(null);
  const [filesFor, setFilesFor] = useState<ExpertiseCase | null>(null);
  const { run } = useAction();
  const d = data.data;

  const change = async (c: ExpertiseCase, s: ExpertiseStatus) => {
    const r = await run(() => expertiseApi.setStatus(c.id, s), { success: `${c.carModel}: ${EXPERTISE_STATUS_LABELS[s].toLowerCase()}` });
    if (r) data.refresh();
  };
  const menu = (c: ExpertiseCase): MenuItem[] => {
    const photos: MenuItem = { label: 'Фото и документы', icon: 'camera', onClick: () => setFilesFor(c) };
    const open: MenuItem = { label: 'Заключение', icon: 'scan', onClick: () => navigate(`/expertise/${c.id}`) };
    if (c.status === 'issued' || c.status === 'cancelled') return [open, photos, ...(manage ? [{ label: 'Данные дела', icon: 'info' as const, onClick: () => setEdit(c) }] : [])];
    const steps: Array<[ExpertiseStatus, MenuItem['icon']]> = [['inspection', 'eye'], ['in_work', 'edit'], ['ready', 'check']];
    return [
      open,
      photos,
      ...(manage ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => setEdit(c) }] : []),
      ...steps.filter(([s]) => s !== c.status && (manage || EXPERT_STATUSES.includes(s))).map(([s, icon]) => ({ label: EXPERTISE_STATUS_LABELS[s], icon, onClick: () => change(c, s) })),
      ...(manage && c.fee <= c.settled ? [{ label: 'Выдать заключение', icon: 'send' as const, onClick: () => change(c, 'issued') }] : []),
      ...(manage && c.settled === 0 ? [{ label: 'Отменить дело', icon: 'close' as const, danger: true, onClick: () => change(c, 'cancelled') }] : []),
    ];
  };

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        {manage && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')}>
            Дело
          </Button>
        )}
      </Toolbar>
      <Chips scroll value={status} onChange={setStatus} options={[{ value: '', label: 'Все' }, ...(Object.keys(EXPERTISE_STATUS_LABELS) as ExpertiseStatus[]).map((s) => ({ value: s, label: EXPERTISE_STATUS_LABELS[s] }))]} />
      <div className="mt-3">
        <SearchBox value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Автомобиль, госномер, VIN, номер дела, клиент" />
      </div>
      {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
      {!d ? (
        <div className="mt-3"><Skeleton card lines={4} /></div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground">
            <span>В работе: <b className="text-foreground">{d.open}</b></span>
            <span>Готово к выдаче: <b className="text-foreground">{d.ready}</b></span>
            {!d.mineOnly && <span>К оплате: <b className="text-foreground tabular-nums">{formatUZS(d.unpaid)}</b></span>}
          </div>
          {!d.mineOnly && d.byExpert.length > 0 && (
            <details className="mt-1 text-[13px] text-muted-foreground">
              <summary className="min-h-10 lg:min-h-9 cursor-pointer py-1.5">По экспертам</summary>
              <div className="flex flex-col gap-0.5 pb-1">
                {d.byExpert.map((x) => (
                  <div key={x.name}>
                    <b className="text-foreground">{x.name}</b> — в работе {x.open}, выдано в этом месяце {x.issuedMonth}
                  </div>
                ))}
              </div>
            </details>
          )}
          <div className={cardList}>
            {d.cases.length === 0 ? (
              <EmptyState icon="inbox" title={d.mineOnly ? 'Вам пока не назначено дел' : 'Дел нет'} text={manage ? 'Примите первое дело кнопкой «+ Дело».' : undefined} />
            ) : (
              d.cases.map((c) => {
                const left = c.fee - c.settled;
                return (
                  <div {...cardItem()} key={c.id}>
                    <div className={itemMain}>
                      <div className={itemTitle}>
                        <Link to={`/expertise/${c.id}`} className="text-inherit no-underline hover:underline">
                          {c.carModel}
                          {c.carYear ? `, ${c.carYear}` : ''}
                          {c.plate ? ` · ${c.plate}` : ''}
                        </Link>
                      </div>
                      <div className={itemSub}>
                        {c.number ? `№ ${c.number} · ` : ''}
                        {c.customerName ? `${c.customerName}${c.customerPhone ? ` · ${formatPhone(c.customerPhone)}` : ''} · ` : ''}
                        {c.purpose ? `${c.purpose} · ` : ''}
                        {formatDate(c.receivedOn)}
                        {c.expertName ? ` · эксперт ${c.expertName}` : ''}
                      </div>
                    </div>
                    <div className={itemSide}>
                      {!d.mineOnly && <b className="tabular-nums">{formatUZS(c.fee)}</b>}
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Badge tone={TONES[c.status]}>{EXPERTISE_STATUS_LABELS[c.status]}</Badge>
                        {c.missingCount === undefined ? null : c.missingCount === 0 ? <Badge tone="success">заполнено</Badge> : <Badge tone="neutral">не заполнено: {c.missingCount}</Badge>}
                        {c.editedAfterIssue ? <Badge tone="warning">изменено после скачивания</Badge> : c.conclusionIssued ? <Badge tone="neutral">заключение скачано</Badge> : null}
                        {!d.mineOnly && c.status !== 'cancelled' && (left > 0 ? <Badge tone="warning">осталось {formatUZS(left)}</Badge> : c.fee > 0 ? <Badge tone="success">оплачено</Badge> : null)}
                      </div>
                    </div>
                    {payRight && c.status !== 'cancelled' && left > 0 && (
                      <Button size="sm" onClick={() => setPayFor(c)}>
                        Оплата
                      </Button>
                    )}
                    <Menu items={menu(c)} />
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
      {edit && (
        <CaseSheet
          item={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onDone={() => {
            setEdit(null);
            data.refresh();
          }}
        />
      )}
      {filesFor && (
        <Sheet title={`Фото и документы · ${filesFor.carModel}`} onClose={() => setFilesFor(null)} footer={<SheetActions onCancel={() => setFilesFor(null)} cancelText="Закрыть" />}>
          <FileGallery refType="expertise_case" refId={filesFor.id} canEdit={filesFor.status !== 'issued' && filesFor.status !== 'cancelled'} title="Снимки и бумаги по делу" />
        </Sheet>
      )}
      {payFor && (
        <PaySheet
          item={payFor}
          onClose={() => setPayFor(null)}
          onDone={() => {
            setPayFor(null);
            data.refresh();
          }}
        />
      )}
    </div>
  );
}

const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(/\s+/g, '')));

function CaseSheet({ item, onClose, onDone }: { item: ExpertiseCase | null; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const experts = usePolling(() => expertiseApi.experts(), 0);
  const [expertsOpen, setExpertsOpen] = useState(false);
  const closed = item?.status === 'issued' || item?.status === 'cancelled';
  const [carModel, setCarModel] = useState(item?.carModel ?? '');
  const [carYear, setCarYear] = useState(item?.carYear ? String(item.carYear) : '');
  const [plate, setPlate] = useState(item?.plate ?? '');
  const [vin, setVin] = useState(item?.vin ?? '');
  const [mileage, setMileage] = useState(item?.mileage !== null && item?.mileage !== undefined ? String(item.mileage) : '');
  const [ownerName, setOwnerName] = useState(item?.ownerName ?? '');
  const [purpose, setPurpose] = useState(item?.purpose ?? '');
  const [number, setNumber] = useState(item?.number ?? '');
  const [receivedOn, setReceivedOn] = useState(item?.receivedOn ?? todayISO());
  // Дата заключения: пусто — день приёма. Номер дела строится по ней
  const [reportedOn, setReportedOn] = useState(item?.reportedOn ?? '');
  const numberDate = reportedOn || receivedOn;
  const [expertId, setExpertId] = useState(item?.expertId ? String(item.expertId) : '');
  const [fee, setFee] = useState<number | null>(item?.fee ?? null);
  const [note, setNote] = useState(item?.note ?? '');
  const [customer, setCustomer] = useState<CustomerValue>(item?.customerId ? { customerId: item.customerId, customerName: item.customerName ?? '', phone: item.customerPhone ?? '' } : emptyCustomer);
  const year = num(carYear);
  const form = useFormError([
    ['carModel', !carModel.trim() && 'Укажите автомобиль'],
    ['carYear', year !== null && !(year >= 1950 && year <= new Date().getFullYear() + 1) && `Год — от 1950 до ${new Date().getFullYear() + 1}`],
    ['vin', vin.trim() !== '' && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin.trim()) && 'VIN — 17 знаков, латиница и цифры без I, O, Q'],
    ['plate', plate.trim() !== '' && plateError(plate, detectPlateKind(plate)) !== null && plateError(plate, detectPlateKind(plate))],
    ['ownerName', ownerName.trim() !== '' && ownerNameError(ownerName)],
    ['reportedOn', reportedOn !== '' && reportedOn < receivedOn && 'Дата заключения не может быть раньше даты приёма'],
    ['fee', fee === null && 'Укажите сумму за заключение (0 — бесплатно)'],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = {
      carModel: carModel.trim(),
      carYear: year,
      plate: plate.trim(),
      vin: vin.trim(),
      mileage: num(mileage),
      ownerName: ownerName.trim(),
      purpose: purpose.trim(),
      number: number.trim(),
      receivedOn,
      reportedOn: reportedOn || null,
      expertId: expertId ? Number(expertId) : null,
      fee: fee ?? 0,
      note: note.trim(),
      customerId: customer.customerId,
      customerName: customer.customerName.trim() || undefined,
      phone: customer.phone || undefined,
    };
    const r = await run(() => expertiseApi.save(item?.id, body), { success: item ? 'Дело изменено' : 'Дело принято', onError: form.handle });
    if (r) onDone();
  }
  return (
    <Sheet
      title={item ? `Дело · ${item.carModel}` : 'Новое дело'}
      onClose={onClose}
      locked={pending}
      footer={closed ? <SheetActions onCancel={onClose} cancelText="Закрыть" /> : <SheetActions onCancel={onClose} primaryText={item ? 'Сохранить' : 'Принять дело'} onPrimary={submit} loading={pending} />}
    >
      {closed && <div className="text-[14px] text-muted-foreground">Дело закрыто — данные только для просмотра.</div>}
      <fieldset disabled={closed} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <Field label="Автомобиль *" error={form.of('carModel')}>
          <Input type="text" list="exp-models" value={carModel} maxLength={100} autoFocus placeholder="Chevrolet Malibu" onChange={(e) => setCarModel(e.target.value)} />
          <datalist id="exp-models">
            {CAR_MODELS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        <div className={formRow}>
          <Field label="Год" error={form.of('carYear')}>
            <Input type="text" inputMode="numeric" value={carYear} maxLength={4} placeholder={String(new Date().getFullYear())} onChange={(e) => setCarYear(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <PlateField value={plate} onChange={setPlate} />
        </div>
        <div className={formRow}>
          <VinField value={vin} onChange={setVin} carYear={year} />
          <Field label="Пробег, км">
            <Input type="text" inputMode="numeric" value={mileage} maxLength={7} onChange={(e) => setMileage(e.target.value.replace(/\D/g, ''))} />
          </Field>
        </div>
        <CustomerPicker value={customer} onChange={setCustomer} label="Клиент (заказчик)" error={form.of('customerName')} />
        <OwnerNameField value={ownerName} onChange={setOwnerName} />
        <div className={formRow}>
          <Field label="Цель экспертизы">
            <Input type="text" value={purpose} maxLength={120} placeholder="ДТП, оценка, страховая" onChange={(e) => setPurpose(e.target.value)} />
          </Field>
          <NumberSeqField series="expertise_case" date={numberDate} value={number} onChange={setNumber} excludeId={item?.id} isNew={!item} label="Номер дела" />
        </div>
        <div className={formRow}>
          <Field label="Принято">
            <Input type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
          </Field>
          <Field label="Дата заключения" error={form.of('reportedOn')} hint="Пусто — день приёма. По ней строится номер дела">
            <Input type="date" value={reportedOn} min={receivedOn} onChange={(e) => setReportedOn(e.target.value)} />
          </Field>
          <Field label="Эксперт" error={form.of('expertId')} hint={experts.data && experts.data.length === 0 ? 'Список пуст — добавьте эксперта по имени кнопкой ниже' : undefined}>
            <div className="flex flex-col gap-1.5">
              <NativeSelect value={expertId} onChange={(e) => setExpertId(e.target.value)}>
                <option value="">Не назначен</option>
                {(experts.data ?? ([] as ExpertiseExpert[])).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </NativeSelect>
              <button type="button" className="min-h-10 lg:min-h-9 cursor-pointer self-start text-left text-[13px] text-primary" onClick={() => setExpertsOpen(true)}>
                + Добавить эксперта по имени / список экспертов
              </button>
            </div>
          </Field>
        </div>
        <Field label="Сумма за заключение *" error={form.of('fee')} hint={item && item.settled > 0 ? `Уже оплачено ${formatUZS(item.settled)} — меньше нельзя` : undefined}>
          <MoneyInput value={fee} onChange={setFee} />
        </Field>
        <Field label="Заметка">
          <Textarea rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </fieldset>
      {expertsOpen && <ExpertsSheet onClose={() => setExpertsOpen(false)} onChanged={() => experts.refresh()} onAdded={(e) => setExpertId(String(e.id))} />}
    </Sheet>
  );
}

function PaySheet({ item, onClose, onDone }: { item: ExpertiseCase; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const left = item.fee - item.settled;
  const [amount, setAmount] = useState<number | null>(left);
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const total = amount ?? 0;
  const err = total <= 0 ? 'Укажите сумму' : total > left ? `Не больше остатка: ${formatUZS(left)}` : choiceError(choice, total, false);
  const save = () => run(() => expertiseApi.pay(item.id, { amount: total, payments: buildFixedSettlement(choice, total).payments }), { success: 'Оплата принята' }).then((r) => r && onDone());
  return (
    <Sheet title={`Оплата · ${item.carModel}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={`Принять ${formatUZS(total)}`} onPrimary={save} loading={pending} disabled={!!err} />}>
      <div className="flex flex-col gap-3">
        <Field label="Сумма" hint={`К оплате осталось ${formatUZS(left)}. Можно принять часть — предоплату`}>
          <MoneyInput value={amount} onChange={setAmount} autoFocus />
        </Field>
        {total > 0 && total <= left && <PaymentPicker total={total} value={choice} onChange={setChoice} canDebt={false} />}
        {err && total > 0 && <div className="text-[13px] text-money-out">{err}</div>}
      </div>
    </Sheet>
  );
}
