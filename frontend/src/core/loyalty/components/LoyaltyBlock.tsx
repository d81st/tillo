import { useEffect, useState } from 'react';
import { formatNumber } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Field, MoneyInput } from '../../../shared/ui';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../customers';
import { pointsFor } from '../loyalty.model';
import type { LoyaltyChoice } from '../loyalty.types';
import * as loyaltyApi from '../loyalty.api';

/**
 * «Бонусы клиента» в окне оплаты: чьи баллы (клиент счёта или найденный по телефону),
 * сколько есть, списать часть счёта баллами. Начисление за деньги — само, на сервере.
 * Программа выключена — блока нет.
 */
export default function LoyaltyBlock({
  customerId,
  base,
  paidMoney,
  value,
  onChange,
}: {
  /** Клиент, уже привязанный к счёту (сессия, визит); null — можно найти по телефону */
  customerId: number | null;
  /** Сумма, на которую можно списать баллы (что осталось оплатить до баллов) */
  base: number;
  /** Сколько клиент заплатит деньгами — для подсказки «начислим N» */
  paidMoney: number;
  value: LoyaltyChoice;
  onChange: (v: LoyaltyChoice) => void;
}) {
  const status = usePolling(() => loyaltyApi.status(), 0);
  const [picked, setPicked] = useState<CustomerValue>(emptyCustomer);
  const cid = customerId ?? picked.customerId ?? null;
  const card = usePolling(() => (cid && status.data?.on ? loyaltyApi.customer(cid, base) : Promise.resolve(null)), 0, [cid, base, status.data?.on]);
  const [useIt, setUseIt] = useState(false);

  // Клиент сменился — меняем, чьи баллы; списание сбрасываем
  useEffect(() => {
    if (value.customerId !== cid) onChange({ customerId: cid, redeem: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid]);
  // Счёт уменьшился — списание не больше, чем можно
  const can = card.data?.canRedeem ?? 0;
  useEffect(() => {
    if (value.redeem > can) onChange({ customerId: cid, redeem: can });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can]);

  if (!status.data?.on) return null;
  const earn = pointsFor(paidMoney, status.data.earnPct);
  return (
    <Card className="flex flex-col gap-2.5 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <b>Бонусы клиента</b>
        {card.data && <span className="text-[14px] tabular-nums">{formatNumber(card.data.balance)} баллов</span>}
      </div>
      {!customerId && <CustomerPicker value={picked} onChange={setPicked} label="Клиент по телефону" />}
      {cid && card.data && (
        <>
          {can > 0 ? (
            <div className="flex items-start justify-between gap-3">
              <label htmlFor="use-points" className="min-w-0 text-[14px]">
                Списать баллами
                <span className="block text-[12.5px] text-muted-foreground">до {formatNumber(can)} — не больше {card.data.maxRedeemPct}% счёта</span>
              </label>
              <Switch
                id="use-points"
                checked={useIt}
                onCheckedChange={(v) => {
                  setUseIt(v);
                  onChange({ customerId: cid, redeem: v ? can : 0 });
                }}
                aria-label="Списать баллы"
              />
            </div>
          ) : (
            <div className="text-[13px] text-muted-foreground">{card.data.balance > 0 ? 'На этот счёт списать нельзя' : 'Баллов пока нет'}</div>
          )}
          {useIt && can > 0 && (
            <Field label="Сколько баллов">
              <MoneyInput value={value.redeem} onChange={(v) => onChange({ customerId: cid, redeem: Math.min(can, Math.max(0, v ?? 0)) })} />
            </Field>
          )}
        </>
      )}
      {cid && earn > 0 && <div className="text-[12.5px] text-muted-foreground">За оплату начислим {formatNumber(earn)} баллов ({status.data.earnPct}%)</div>}
      {!cid && <div className="text-[12.5px] text-muted-foreground">Найдите клиента — баллы начислятся за эту оплату ({status.data.earnPct}%)</div>}
    </Card>
  );
}
