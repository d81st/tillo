import { createEffect, createSignal, on, Show } from 'solid-js';
import { formatNumber } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Field, MoneyInput } from '../../../solid/shared/ui';
import { Card, Switch } from '../../../solid/components/ui/parts.solid';
import CustomerPicker from '../../customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '../../customers/customers.value';
import { pointsFor } from '../loyalty.model';
import type { LoyaltyChoice } from '../loyalty.types';
import { rpc } from '../../../shared/rpc';

/**
 * «Бонусы клиента» в окне оплаты (как LoyaltyBlock.tsx): чьи баллы (клиент счёта или найденный по телефону),
 * сколько есть, списать часть счёта баллами. Начисление за деньги — само, на сервере. Программа выключена — блока нет.
 */
export default function LoyaltyBlock(props: {
  /** Клиент, уже привязанный к счёту (сессия, визит); null — можно найти по телефону */
  customerId: number | null;
  /** Сумма, на которую можно списать баллы (что осталось оплатить до баллов) */
  base: number;
  /** Сколько клиент заплатит деньгами — для подсказки «начислим N» */
  paidMoney: number;
  value: LoyaltyChoice;
  onChange: (v: LoyaltyChoice) => void;
}) {
  const status = createLiveQuery({ fetch: () => rpc.loyalty.status() });
  const [picked, setPicked] = createSignal<CustomerValue>(emptyCustomer);
  const cid = () => props.customerId ?? picked().customerId ?? null;
  const card = createLiveQuery({
    source: () => [cid(), props.base, !!status.data()?.on] as const,
    fetch: ([id, base, on]) => (id && on ? rpc.loyalty.customer({ id, base: base === undefined ? undefined : Math.max(0, Math.floor(base)) }) : Promise.resolve(null)),
  });
  const [useIt, setUseIt] = createSignal(false);
  const can = () => card.data()?.canRedeem ?? 0;

  // Клиент сменился — меняем, чьи баллы; списание сбрасываем
  createEffect(
    on(cid, (id) => {
      if (props.value.customerId !== id) props.onChange({ customerId: id, redeem: 0 });
    }),
  );
  // Счёт уменьшился — списание не больше, чем можно
  createEffect(
    on(can, (c) => {
      if (props.value.redeem > c) props.onChange({ customerId: cid(), redeem: c });
    }),
  );

  const earn = () => pointsFor(props.paidMoney, status.data()?.earnPct ?? 0);
  return (
    <Show when={status.data()?.on}>
      <Card class="flex flex-col gap-2.5 px-3 py-2.5">
        <div class="flex items-center justify-between gap-2">
          <b>Бонусы клиента</b>
          <Show when={card.data()}>
            <span class="text-[14px] tabular-nums">{formatNumber(card.data()!.balance)} баллов</span>
          </Show>
        </div>
        <Show when={!props.customerId}>
          <CustomerPicker value={picked()} onChange={setPicked} label="Клиент по телефону" />
        </Show>
        <Show when={cid() && card.data()}>
          <Show
            when={can() > 0}
            fallback={<div class="text-[13px] text-muted-foreground">{card.data()!.balance > 0 ? 'На этот счёт списать нельзя' : 'Баллов пока нет'}</div>}
          >
            <div class="flex items-start justify-between gap-3">
              <label for="use-points" class="min-w-0 text-[14px]">
                Списать баллами
                <span class="block text-[12.5px] text-muted-foreground">
                  до {formatNumber(can())} — не больше {card.data()!.maxRedeemPct}% счёта
                </span>
              </label>
              <Switch
                id="use-points"
                aria-label="Списать баллы"
                checked={useIt()}
                onCheckedChange={(v) => {
                  setUseIt(v);
                  props.onChange({ customerId: cid(), redeem: v ? can() : 0 });
                }}
              />
            </div>
          </Show>
          <Show when={useIt() && can() > 0}>
            <Field label="Сколько баллов">
              <MoneyInput value={props.value.redeem} onChange={(v) => props.onChange({ customerId: cid(), redeem: Math.min(can(), Math.max(0, v ?? 0)) })} />
            </Field>
          </Show>
        </Show>
        <Show when={cid() && earn() > 0}>
          <div class="text-[12.5px] text-muted-foreground">
            За оплату начислим {formatNumber(earn())} баллов ({status.data()!.earnPct}%)
          </div>
        </Show>
        <Show when={!cid()}>
          <div class="text-[12.5px] text-muted-foreground">Найдите клиента — баллы начислятся за эту оплату ({status.data()!.earnPct}%)</div>
        </Show>
      </Card>
    </Show>
  );
}
