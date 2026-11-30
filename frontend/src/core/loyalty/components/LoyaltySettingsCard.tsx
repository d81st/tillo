import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { formatNumber, plural } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Field, NumberStepper, Skeleton, Switch, formRow, useAction, useFormError } from '../../../shared/ui';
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
  // Сохраняется само, как остальные настройки на вкладке: через секунду после изменения, если всё верно
  const dirty = useRef(false);
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    dirty.current = true;
    set(v);
  };
  useEffect(() => {
    if (!dirty.current || !edit) return;
    const t = setTimeout(async () => {
      if (!form.valid()) return;
      dirty.current = false;
      const r = await run(() => loyaltyApi.saveSettings<Settings>({ on, earnPct: earnN || 0, maxRedeemPct: Number(max) || 0 }), { success: 'Настройки сохранены', onError: form.handle });
      if (r) q.setData(r);
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, earn, max]);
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
            <Switch checked={on} onChange={change(setOn)} disabled={!edit} label="Начислять и списывать баллы" />
            {on && (
              <div className={formRow}>
                <Field label="Начислять, % от оплаты" error={form.of('earnPct')} hint={earnN > 0 ? `С чека 100 000 — ${formatNumber(Math.floor(1000 * earnN))} баллов` : undefined}>
                  <NumberStepper value={earn} onChange={change(setEarn)} min={0} max={30} step={1} suffix="%" label="Процент начисления" disabled={!edit} />
                </Field>
                <Field label="Оплатить баллами, до % счёта" error={form.of('maxRedeemPct')}>
                  <NumberStepper value={max} onChange={change(setMax)} min={0} max={100} step={10} suffix="%" label="Доля счёта баллами" disabled={!edit} />
                </Field>
              </div>
            )}
            {d.outstanding > 0 && (
              <div className="text-[13px] text-muted-foreground">
                Сейчас у {d.customers} {plural(d.customers, 'клиента', 'клиентов', 'клиентов')} {formatNumber(d.outstanding)} баллов — это будущие скидки.
              </div>
            )}
            {pending && <div className="text-[13px] text-muted-foreground">Сохраняем…</div>}
          </>
        )}
      </section>
    </Card>
  );
}
