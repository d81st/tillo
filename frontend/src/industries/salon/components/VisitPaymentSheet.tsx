import { useMemo, useState } from 'react';
import { ApiError } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Chips, Field, MoneyInput, NumberStepper, Sheet, SheetActions, TotalDue, fieldMsg, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../shared/ui';
import type { Visit } from '../salon.types';
import { PaymentPicker, buildSettlement, choiceError, debtPart, initialChoice, type PaymentChoice } from '../../../core/payments';
import { LoyaltyBlock, loyaltyBody, type LoyaltyChoice } from '../../../core/loyalty';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import * as salonApi from '../salon.api';

type DiscountMode = 'none' | 'p10' | 'p20' | 'custom';

/** Та же формула, что на сервере: процент от суммы, вверх до 100 сум */
function fromPercent(base: number, pct: number) {
  if (pct <= 0) return 0;
  return Math.min(base, Math.ceil((base * pct) / 100 / 100) * 100);
}

/** Оплата визита салона: услуги + товары − скидка → наличные / карта / долг / смешанно */
export default function VisitPaymentSheet({ visit, onClose, onDone }: { visit: Visit; onClose: () => void; onDone: () => void }) {
  const { user, can } = useAuth();
  const { run, pending } = useAction();
  const form = useFormError();
  const [choice, setChoice] = useState<PaymentChoice>(
    initialChoice(visit.customerId ? { customerId: visit.customerId, customerName: visit.customerName ?? '', phone: '' } : undefined),
  );
  const [dMode, setDMode] = useState<DiscountMode>('none');
  const [dPercent, setDPercent] = useState(0);
  const [dAmount, setDAmount] = useState<number | null>(null);
  const [dReason, setDReason] = useState('');
  const [note, setNote] = useState('');
  const [passId, setPassId] = useState<number | null>(null);
  const [giftCode, setGiftCode] = useState('');
  const [gift, setGift] = useState<{ id: number; code: string; balance: number } | null>(null);
  const [giftErr, setGiftErr] = useState<string | null>(null);
  // Баллы — после абонемента и сертификата, на то, что осталось (как на сервере)
  const [loyalty, setLoyalty] = useState<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const passes = usePolling(
    () => (visit.customerId ? salonApi.customerPasses<Array<{ id: number; name: string; visitsLeft: number; serviceId: number | null }>>(visit.customerId) : Promise.resolve([])),
    0,
    [visit.customerId],
  );
  const pass = (passes.data ?? []).find((p) => p.id === passId) ?? null;

  const base = visit.servicesAmount + visit.productsAmount;
  const discount = useMemo(() => {
    if (dMode === 'p10') return fromPercent(base, 10);
    if (dMode === 'p20') return fromPercent(base, 20);
    if (dMode === 'custom') return dPercent > 0 ? fromPercent(base, dPercent) : Math.min(base, dAmount ?? 0);
    return 0;
  }, [base, dMode, dPercent, dAmount]);
  const serviceAfter = Math.max(0, visit.servicesAmount - (base > 0 ? Math.round(discount * (visit.servicesAmount / base)) : 0));
  const matched = pass
    ? pass.serviceId
      ? visit.items.filter((i) => i.serviceId === pass.serviceId).reduce((s, i) => s + i.price * i.qty, 0)
      : visit.servicesAmount
    : 0;
  const cover = pass && visit.servicesAmount > 0 && matched > 0 ? Math.round((serviceAfter * matched) / visit.servicesAmount) : 0;
  const afterPass = Math.max(0, base - discount - cover);
  const giftCover = gift ? Math.min(gift.balance, afterPass) : 0;
  const pointsBase = Math.max(0, afterPass - giftCover);
  const redeem = Math.min(loyalty.redeem, pointsBase);
  const total = Math.max(0, pointsBase - redeem);
  const discountPct = base > 0 ? (discount / base) * 100 : 0;
  const discountErr =
    discount > 0 && dReason.trim().length < 2
      ? 'Укажите причину скидки'
      : discount > 0 && discountPct > (user?.discountLimitPct ?? 0) + 1e-9
        ? `Ваш лимит скидки — ${user?.discountLimitPct ?? 0}%`
        : null;
  const payErr = total > 0 ? choiceError(choice, total, can('debts.manage')) : null;
  const debt = total > 0 ? debtPart(choice, total) : 0;

  async function submit() {
    const { settlement, payRest } = total > 0 ? buildSettlement(choice, total) : { settlement: { payments: [] }, payRest: undefined };
    const body = {
      settlement,
      payRest,
      discount:
        discount > 0
          ? { ...(dMode === 'custom' && dPercent === 0 ? { amount: discount } : { percent: dMode === 'p10' ? 10 : dMode === 'p20' ? 20 : dPercent }), reason: dReason.trim() }
          : undefined,
      note: note.trim(),
      salonPassId: passId ?? undefined,
      giftCardId: gift && giftCover > 0 ? gift.id : undefined,
      loyalty: loyaltyBody(loyalty.customerId ? { customerId: loyalty.customerId, redeem } : null),
    };
    const success = total > 0
      ? `Оплата ${formatUZS(total)} принята`
      : giftCover > 0 && cover === 0
        ? 'Оплачено сертификатом'
        : cover > 0 && giftCover === 0
          ? 'Визит списан с абонемента'
          : 'Оплачено абонементом и сертификатом';
    const r = await run(() => salonApi.closeVisit(visit.id, body), {
      success,
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet
      title={`Оплата — ${visit.customerName ?? 'Клиент'}`}
      onClose={onClose}
      locked={pending}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={debt > 0 && debt === total ? `В долг ${formatUZS(debt)}` : `Принять ${formatUZS(total)}`}
          tone={debt > 0 && debt === total ? 'warning' : 'success'}
          onPrimary={submit}
          loading={pending}
          disabled={!!discountErr || !!payErr}
        />
      }
    >
      <div className={lineStack}>
        {visit.items.map((i) => (
          <div {...lineRow('sub')} key={i.id}>
            <span className={lineLabel}>{i.qty > 1 ? `${i.name} × ${i.qty}` : i.name}</span>
            <span className={lineValue}>{formatUZS(i.price * i.qty)}</span>
          </div>
        ))}
        {visit.productsAmount > 0 && (
          <div {...lineRow('sub')}>
            <span className={lineLabel}>Товары</span>
            <span className={lineValue}>{formatUZS(visit.productsAmount)}</span>
          </div>
        )}
        {discount > 0 && (
          <div {...lineRow()}>
            <span className={lineLabel}>
              <Icon name="tag" size={16} /> Скидка
            </span>
            <span className={cn(lineValue, 'text-money-out')}>−{formatUZS(discount)}</span>
          </div>
        )}
      </div>
      <Field
        label="Сертификат"
        hint={gift ? `Спишется ${formatUZS(giftCover)} · останется ${formatUZS(gift.balance - giftCover)}` : 'Код с карты'}
        error={giftErr ?? undefined}
      >
        <div className="flex gap-2">
          <Input
            value={giftCode}
            placeholder="Код"
            onChange={(e) => {
              setGiftCode(e.target.value.toUpperCase());
              setGift(null);
              setGiftErr(null);
            }}
          />
          <Button
            type="button"
            disabled={!giftCode.trim() || pending}
            onClick={async () => {
              setGift(null);
              setGiftErr(null);
              try {
                setGift(await salonApi.lookupGift<{ id: number; code: string; balance: number }>(giftCode.trim()));
              } catch (e) {
                setGiftErr(e instanceof ApiError ? e.message : 'Сертификат не найден');
              }
            }}
          >
            Найти
          </Button>
        </div>
      </Field>
      {(passes.data ?? []).length > 0 && (
        <Field label="Абонемент" hint={cover > 0 ? `Услуги на ${formatUZS(cover)} спишутся с пакета` : 'Выберите пакет, если он покрывает эти услуги'}>
          <Chips
            value={passId}
            onChange={(id) => setPassId(id === passId ? null : id)}
            options={(passes.data ?? []).map((p) => ({ value: p.id, label: `${p.name} · ${p.visitsLeft}` }))}
          />
        </Field>
      )}
      <TotalDue label="Итого к оплате" value={formatUZS(total)} />

      {can('discount.apply') && (
        <Card className="flex flex-col gap-2.5 px-3 py-2.5">
          <Field label="Скидка" error={form.of('discount', 'discountReason')}>
            <Chips
              options={[
                { value: 'none', label: 'Нет' },
                { value: 'p10', label: '−10%' },
                { value: 'p20', label: '−20%' },
                { value: 'custom', label: 'Своя' },
              ]}
              value={dMode}
              onChange={(v) => {
                setDMode(v as DiscountMode);
                if (v !== 'custom') setDPercent(0);
              }}
            />
          </Field>
          {dMode === 'custom' && (
            <div className={formRow}>
              <Field label="Процент">
                <NumberStepper value={dPercent ? String(dPercent) : ''} onChange={(v) => { setDPercent(Math.min(100, Number(v) || 0)); setDAmount(null); }} min={0} max={100} step={5} suffix="%" label="Процент скидки" />
              </Field>
              <Field label="или сумма">
                <MoneyInput value={dAmount} onChange={(v) => { setDAmount(v); setDPercent(0); }} />
              </Field>
            </div>
          )}
          {dMode !== 'none' && (
            <Field label="Причина *" error={discountErr ?? undefined} hint={`Ваш лимит скидки — ${user?.discountLimitPct ?? 0}%`}>
              <Input type="text" value={dReason} maxLength={200} placeholder="Постоянный клиент…" onChange={(e) => setDReason(e.target.value)} />
            </Field>
          )}
        </Card>
      )}

      {redeem > 0 && <div className="text-[14px]">Баллами: <b className="text-money-in">−{formatUZS(redeem)}</b></div>}
      <LoyaltyBlock customerId={visit.customerId ?? null} base={pointsBase} paidMoney={total} value={loyalty} onChange={setLoyalty} />
      {total > 0 && <PaymentPicker total={total} value={choice} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />}
      {payErr && <div className={fieldMsg}>{payErr}</div>}
      {form.of('payments', 'customerName', 'phone') && <div className={fieldMsg}>{form.of('payments', 'customerName', 'phone')}</div>}
      <Field label="Заметка">
        <Input type="text" value={note} maxLength={500} placeholder="Необязательно" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}
