import { useEffect, useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { formatNumber, plural } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Field, NumberStepper, Skeleton, Switch, formRow, useAction, useFormError } from '../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import * as loyaltyApi from '../loyalty.api';

interface Settings {
  on: boolean;
  earnPct: number;
  maxRedeemPct: number;
  outstanding: number;
  customers: number;
  group?: string | null;
}

/** Программа лояльности: включить, процент начисления, какую часть счёта можно оплатить баллами */
export default function LoyaltySettingsCard() {
  const { can } = useAuth();
  const q = usePolling(() => loyaltyApi.settings<Settings>(), 0);
  const { run, pending } = useAction();
  const [on, setOn] = useState(false);
  const [earn, setEarn] = useState('3');
  const [max, setMax] = useState('50');
  const { user } = useAuth();
  // Общие баллы группы: правила одни на группу, меняет владелец
  const edit = can('settings.manage') && (!q.data?.group || user?.role === 'owner');
  useEffect(() => {
    if (!q.data) return;
    setOn(q.data.on);
    setEarn(String(q.data.earnPct || 3));
    setMax(String(q.data.maxRedeemPct));
  }, [q.data]);
  const earnN = Number(earn.replace(',', '.'));
  const form = useFormError([
    ['earnPct', on && (!(earnN > 0) || earnN > 30) && 'Процент — от 0,1 до 30'],
    ['maxRedeemPct', (Number(max) < 0 || Number(max) > 100) && 'Доля — от 0 до 100%'],
  ]);
  async function save() {
    if (!form.valid()) return;
    const r = await run(() => loyaltyApi.saveSettings<Settings>({ on, earnPct: earnN || 0, maxRedeemPct: Number(max) || 0 }), { success: on ? 'Программа лояльности включена' : 'Сохранено', onError: form.handle });
    if (r) q.setData(r);
  }
  const d = q.data;
  return (
    <Card asChild className="flex flex-col gap-2.5">
      <section>
        <CardTitle>
          <Icon name="gift" size={20} /> Бонусы клиентам
        </CardTitle>
        {!d ? (
          <Skeleton lines={2} />
        ) : (
          <>
            <div className="text-[14px] text-muted-foreground">
              Клиент получает баллы с каждой оплаты деньгами и тратит их частью следующего счёта. 1 балл = 1 сум. Баллы общие для всех направлений бизнеса.
            </div>
            {d.group && (
              <div className="rounded-md bg-surface-2 px-3 py-2 text-[13px]">
                Баллы общие в группе «{d.group}»: клиент копит и тратит их во всех её бизнесах (по телефону). Правила одни на группу — меняет владелец.
              </div>
            )}
            <Switch checked={on} onChange={setOn} disabled={!edit} label="Начислять и списывать баллы" />
            {on && (
              <div className={formRow}>
                <Field label="Начислять, % от оплаты" error={form.of('earnPct')} hint={earnN > 0 ? `С чека 100 000 — ${formatNumber(Math.floor(1000 * earnN))} баллов` : undefined}>
                  <NumberStepper value={earn} onChange={setEarn} min={0} max={30} step={1} suffix="%" label="Процент начисления" disabled={!edit} />
                </Field>
                <Field label="Оплатить баллами, до % счёта" error={form.of('maxRedeemPct')}>
                  <NumberStepper value={max} onChange={setMax} min={0} max={100} step={10} suffix="%" label="Доля счёта баллами" disabled={!edit} />
                </Field>
              </div>
            )}
            {d.outstanding > 0 && (
              <div className="text-[13px] text-muted-foreground">
                Сейчас у {d.customers} {plural(d.customers, 'клиента', 'клиентов', 'клиентов')} {formatNumber(d.outstanding)} баллов — это будущие скидки.
              </div>
            )}
            {edit && (
              <Button tone="primary" className="self-start" onClick={save} loading={pending}>
                Сохранить
              </Button>
            )}
          </>
        )}
      </section>
    </Card>
  );
}
