/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { ApiError } from '../../../shared/api';
import { formatUZS } from '../../../shared/format';
import LoyaltyBlock from '../../../core/loyalty/components/LoyaltyBlock.solid';
import { loyaltyBody } from '../../../core/loyalty/loyalty.model';
import type { LoyaltyChoice } from '../../../core/loyalty/loyalty.types';
import PaymentPicker from '../../../core/payments/components/PaymentPicker.solid';
import { buildSettlement, choiceError, debtPart, initialChoice, type PaymentChoice } from '../../../core/payments/payments.choice';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, Input } from '../../../solid/components/ui/parts.solid';
import { Button, Chips, Field, MoneyInput, NumberStepper, Sheet, SheetActions, TotalDue, fieldMsg, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../solid/shared/ui';
import type { Visit } from '../salon.types';
import * as salonApi from '../salon.api';

type DiscountMode = 'none' | 'p10' | 'p20' | 'custom';
type Pass = { id: number; name: string; visitsLeft: number; serviceId: number | null };

/** Та же формула, что на сервере: процент от суммы, вверх до 100 сум */
function fromPercent(base: number, pct: number) {
  if (pct <= 0) return 0;
  return Math.min(base, Math.ceil((base * pct) / 100 / 100) * 100);
}

/**
 * Оплата визита салона: услуги + товары − скидка → наличные / карта / долг / смешанно (как VisitPaymentSheet.tsx).
 * Суммы — по визиту, открытому при нажатии «Оплата»: живые перемены не меняют счёт под рукой у кассира.
 */
export default function VisitPaymentSheet(props: { visit: Visit; onClose: () => void; onDone: () => void }) {
  const visit = props.visit;
  const { user, can } = useAuth();
  const { run, pending } = useAction();
  const form = useFormError();
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice(visit.customerId ? { customerId: visit.customerId, customerName: visit.customerName ?? '', phone: '' } : undefined));
  const [dMode, setDMode] = createSignal<DiscountMode>('none');
  const [dPercent, setDPercent] = createSignal(0);
  const [dAmount, setDAmount] = createSignal<number | null>(null);
  const [dReason, setDReason] = createSignal('');
  const [note, setNote] = createSignal('');
  const [passId, setPassId] = createSignal<number | null>(null);
  const [giftCode, setGiftCode] = createSignal('');
  const [gift, setGift] = createSignal<{ id: number; code: string; balance: number } | null>(null);
  const [giftErr, setGiftErr] = createSignal<string | null>(null);
  // Баллы — после абонемента и сертификата, на то, что осталось (как на сервере)
  const [loyalty, setLoyalty] = createSignal<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const passes = createLiveQuery({ fetch: () => (visit.customerId ? salonApi.customerPasses<Pass[]>(visit.customerId) : Promise.resolve([] as Pass[])) });
  const pass = () => (passes.data() ?? []).find((p) => p.id === passId()) ?? null;

  const base = visit.servicesAmount + visit.productsAmount;
  const discount = createMemo(() => {
    const m = dMode();
    if (m === 'p10') return fromPercent(base, 10);
    if (m === 'p20') return fromPercent(base, 20);
    if (m === 'custom') return dPercent() > 0 ? fromPercent(base, dPercent()) : Math.min(base, dAmount() ?? 0);
    return 0;
  });
  const serviceAfter = () => Math.max(0, visit.servicesAmount - (base > 0 ? Math.round(discount() * (visit.servicesAmount / base)) : 0));
  const matched = () => {
    const p = pass();
    if (!p) return 0;
    return p.serviceId ? visit.items.filter((i) => i.serviceId === p.serviceId).reduce((s, i) => s + i.price * i.qty, 0) : visit.servicesAmount;
  };
  const cover = () => (pass() && visit.servicesAmount > 0 && matched() > 0 ? Math.round((serviceAfter() * matched()) / visit.servicesAmount) : 0);
  const afterPass = () => Math.max(0, base - discount() - cover());
  const giftCover = () => (gift() ? Math.min(gift()!.balance, afterPass()) : 0);
  const pointsBase = () => Math.max(0, afterPass() - giftCover());
  const redeem = () => Math.min(loyalty().redeem, pointsBase());
  const total = () => Math.max(0, pointsBase() - redeem());
  const limit = () => user()?.discountLimitPct ?? 0;
  const discountErr = () => {
    const pct = base > 0 ? (discount() / base) * 100 : 0;
    return discount() > 0 && dReason().trim().length < 2 ? 'Укажите причину скидки' : discount() > 0 && pct > limit() + 1e-9 ? `Ваш лимит скидки — ${limit()}%` : null;
  };
  const payErr = () => (total() > 0 ? choiceError(choice(), total(), can('debts.manage')) : null);
  const debt = () => (total() > 0 ? debtPart(choice(), total()) : 0);

  async function submit() {
    const { settlement, payRest } = total() > 0 ? buildSettlement(choice(), total()) : { settlement: { payments: [] }, payRest: undefined };
    const d = discount();
    const body = {
      settlement,
      payRest,
      discount: d > 0 ? { ...(dMode() === 'custom' && dPercent() === 0 ? { amount: d } : { percent: dMode() === 'p10' ? 10 : dMode() === 'p20' ? 20 : dPercent() }), reason: dReason().trim() } : undefined,
      note: note().trim(),
      salonPassId: passId() ?? undefined,
      giftCardId: gift() && giftCover() > 0 ? gift()!.id : undefined,
      loyalty: loyaltyBody(loyalty().customerId ? { customerId: loyalty().customerId!, redeem: redeem() } : null),
    };
    const success =
      total() > 0
        ? `Оплата ${formatUZS(total())} принята`
        : giftCover() > 0 && cover() === 0
          ? 'Оплачено сертификатом'
          : cover() > 0 && giftCover() === 0
            ? 'Визит списан с абонемента'
            : 'Оплачено абонементом и сертификатом';
    const r = await run(() => salonApi.closeVisit(visit.id, body), { success, onError: form.handle });
    if (r) props.onDone();
  }

  const all = () => debt() > 0 && debt() === total();
  return (
    <Sheet
      title={`Оплата — ${visit.customerName ?? 'Клиент'}`}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText={all() ? `В долг ${formatUZS(debt())}` : `Принять ${formatUZS(total())}`}
          tone={all() ? 'warning' : 'success'}
          onPrimary={() => void submit()}
          loading={pending()}
          disabled={!!discountErr() || !!payErr()}
        />
      }
    >
      <div class={lineStack}>
        <For each={visit.items}>
          {(i) => (
            <div {...lineRow('sub')}>
              <span class={lineLabel}>{i.qty > 1 ? `${i.name} × ${i.qty}` : i.name}</span>
              <span class={lineValue}>{formatUZS(i.price * i.qty)}</span>
            </div>
          )}
        </For>
        <Show when={visit.productsAmount > 0}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>Товары</span>
            <span class={lineValue}>{formatUZS(visit.productsAmount)}</span>
          </div>
        </Show>
        <Show when={discount() > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>
              <Icon name="tag" size={16} /> Скидка
            </span>
            <span class={cn(lineValue, 'text-money-out')}>−{formatUZS(discount())}</span>
          </div>
        </Show>
      </div>
      <Field label="Сертификат" hint={gift() ? `Спишется ${formatUZS(giftCover())} · останется ${formatUZS(gift()!.balance - giftCover())}` : 'Код с карты'} error={giftErr() ?? undefined}>
        <div class="flex gap-2">
          <Input
            value={giftCode()}
            placeholder="Код"
            onInput={(e) => {
              const v = e.currentTarget.value.toUpperCase();
              if (e.currentTarget.value !== v) e.currentTarget.value = v;
              setGiftCode(v);
              setGift(null);
              setGiftErr(null);
            }}
          />
          <Button
            type="button"
            disabled={!giftCode().trim() || pending()}
            onClick={async () => {
              setGift(null);
              setGiftErr(null);
              try {
                setGift(await salonApi.lookupGift<{ id: number; code: string; balance: number }>(giftCode().trim()));
              } catch (e) {
                setGiftErr(e instanceof ApiError ? e.message : 'Сертификат не найден');
              }
            }}
          >
            Найти
          </Button>
        </div>
      </Field>
      <Show when={(passes.data() ?? []).length > 0}>
        <Field label="Абонемент" hint={cover() > 0 ? `Услуги на ${formatUZS(cover())} спишутся с пакета` : 'Выберите пакет, если он покрывает эти услуги'}>
          <Chips value={passId()} onChange={(id) => setPassId(id === passId() ? null : id)} options={(passes.data() ?? []).map((p) => ({ value: p.id, label: `${p.name} · ${p.visitsLeft}` }))} />
        </Field>
      </Show>
      <TotalDue label="Итого к оплате" value={formatUZS(total())} />

      <Show when={can('discount.apply')}>
        <Card class="flex flex-col gap-2.5 px-3 py-2.5">
          <Field label="Скидка" error={form.of('discount', 'discountReason')}>
            <Chips
              options={[
                { value: 'none', label: 'Нет' },
                { value: 'p10', label: '−10%' },
                { value: 'p20', label: '−20%' },
                { value: 'custom', label: 'Своя' },
              ]}
              value={dMode()}
              onChange={(v) => {
                setDMode(v as DiscountMode);
                if (v !== 'custom') setDPercent(0);
              }}
            />
          </Field>
          <Show when={dMode() === 'custom'}>
            <div class={formRow}>
              <Field label="Процент">
                <NumberStepper
                  value={dPercent() ? String(dPercent()) : ''}
                  onChange={(v) => {
                    setDPercent(Math.min(100, Number(v) || 0));
                    setDAmount(null);
                  }}
                  min={0}
                  max={100}
                  step={5}
                  suffix="%"
                  label="Процент скидки"
                />
              </Field>
              <Field label="или сумма">
                <MoneyInput
                  value={dAmount()}
                  onChange={(v) => {
                    setDAmount(v);
                    setDPercent(0);
                  }}
                />
              </Field>
            </div>
          </Show>
          <Show when={dMode() !== 'none'}>
            <Field label="Причина *" error={discountErr() ?? undefined} hint={`Ваш лимит скидки — ${limit()}%`}>
              <Input type="text" value={dReason()} maxLength={200} placeholder="Постоянный клиент…" onInput={(e) => setDReason(e.currentTarget.value)} />
            </Field>
          </Show>
        </Card>
      </Show>

      <Show when={redeem() > 0}>
        <div class="text-[14px]">
          Баллами: <b class="text-money-in">−{formatUZS(redeem())}</b>
        </div>
      </Show>
      <LoyaltyBlock customerId={visit.customerId ?? null} base={pointsBase()} paidMoney={total()} value={loyalty()} onChange={setLoyalty} />
      <Show when={total() > 0}>
        <PaymentPicker total={total()} value={choice()} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />
      </Show>
      <Show when={payErr()}>
        <div class={fieldMsg}>{payErr()}</div>
      </Show>
      <Show when={form.of('payments', 'customerName', 'phone')}>
        <div class={fieldMsg}>{form.of('payments', 'customerName', 'phone')}</div>
      </Show>
      <Field label="Заметка">
        <Input type="text" value={note()} maxLength={500} placeholder="Необязательно" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
