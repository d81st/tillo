import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { formatDateTime, formatNumber } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Button, Field, MoneyInput, Segmented, Sheet, SheetActions, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as loyaltyApi from '../loyalty.api';

const KIND: Record<string, string> = { earn: 'Начислено', redeem: 'Списано', adjust: 'Поправка' };

/** Баллы в карточке клиента: баланс, история, ручная поправка (у того, кто ведёт настройки) */
export default function CustomerPoints({ customerId }: { customerId: number }) {
  const { can } = useAuth();
  const q = usePolling(() => loyaltyApi.customer(customerId), 0, [customerId]);
  const [adjusting, setAdjusting] = useState(false);
  const d = q.data;
  if (!d || (!d.on && d.balance === 0 && d.entries.length === 0)) return null;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <b>Бонусы</b>
        <span className="font-mono text-[18px] font-bold tabular-nums">{formatNumber(d.balance)} баллов</span>
      </div>
      {d.entries.length > 0 && (
        <div className={lineStack}>
          {d.entries.slice(0, 8).map((e) => (
            <div {...lineRow('sub')} key={e.id}>
              <span className={lineLabel}>
                {KIND[e.kind] ?? e.kind}
                <small>
                  {e.reason} · {formatDateTime(e.createdAt)}
                </small>
              </span>
              <span className={cn(lineValue, e.delta > 0 ? 'text-money-in' : 'text-money-out')}>
                {e.delta > 0 ? '+' : '−'}
                {formatNumber(Math.abs(e.delta))}
              </span>
            </div>
          ))}
        </div>
      )}
      {can('settings.manage') && (
        <Button tone="ghost" size="sm" className="self-start" onClick={() => setAdjusting(true)}>
          Начислить или списать вручную
        </Button>
      )}
      {adjusting && (
        <AdjustSheet
          customerId={customerId}
          balance={d.balance}
          onClose={() => setAdjusting(false)}
          onDone={() => {
            setAdjusting(false);
            q.refresh();
          }}
        />
      )}
    </section>
  );
}

function AdjustSheet({ customerId, balance, onClose, onDone }: { customerId: number; balance: number; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [mode, setMode] = useState<'add' | 'sub'>('add');
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const form = useFormError([
    ['delta', !(amount && amount > 0) ? 'Укажите количество баллов' : mode === 'sub' && amount > balance && `На счету ${formatNumber(balance)}`],
    ['reason', reason.trim().length < 2 && 'Укажите причину'],
  ]);
  async function submit() {
    if (!form.valid() || !amount) return;
    const r = await run(() => loyaltyApi.adjust(customerId, { delta: mode === 'add' ? amount : -amount, reason: reason.trim() }), { success: 'Баллы обновлены', onError: form.handle });
    if (r) onDone();
  }
  return (
    <Sheet title="Поправка баллов" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      <Segmented block value={mode} onChange={setMode} options={[{ value: 'add', label: 'Начислить' }, { value: 'sub', label: 'Списать' }]} />
      <Field label="Баллов" error={form.of('delta')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Причина *" error={form.of('reason')}>
        <Input type="text" value={reason} maxLength={200} placeholder="Подарок на день рождения" onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Sheet>
  );
}
