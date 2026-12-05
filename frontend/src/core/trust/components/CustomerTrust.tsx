import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { formatDateTime, formatNumber, plural } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, Field, MoneyInput, Segmented, Sheet, SheetActions, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import * as trustApi from '../trust.api';
import type { CustomerTrust as Data } from '../trust.types';

const sign = (n: number) => `${n > 0 ? '+' : '−'}${formatNumber(Math.abs(n))}`;

/**
 * Баллы доверия в карточке клиента: уровень, сколько до следующего, открыт ли долг, из чего сложились баллы.
 * Пока программа у бизнеса выключена — ничего не показывает.
 */
export default function CustomerTrust({ customerId }: { customerId: number }) {
  const { can } = useAuth();
  const q = usePolling(() => trustApi.customer(customerId), 0, [customerId]);
  const [adjusting, setAdjusting] = useState(false);
  const d = q.data;
  if (!d || !d.on) return null;
  const prev = d.levels[d.levelIndex]?.min ?? 0;
  const next = d.levels[d.levelIndex + 1];
  const pct = next ? Math.max(0, Math.min(100, Math.round(((d.points - prev) / (next.min - prev)) * 100))) : 100;
  const earned = d.parts.filter((p) => p.count !== 0 && p.points !== 0);
  return (
    <section className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface-2 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-bold">
          <Icon name="shield" size={20} /> Доверие: {d.level}
        </span>
        <span className="font-mono text-[18px] font-bold tabular-nums">
          {formatNumber(d.points)} {plural(d.points, 'балл', 'балла', 'баллов')}
        </span>
      </div>
      <Progress value={pct} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted-foreground">
        <span>{d.nextLevel && d.toNext !== null ? `до «${d.nextLevel}» ещё ${formatNumber(Math.max(0, d.toNext))}` : 'высший уровень'}</span>
        <Badge tone={d.debtOpen ? 'success' : 'neutral'} icon={d.debtOpen ? 'check' : 'lock'}>
          {d.debtOpen ? 'в долг можно' : `в долг с ${formatNumber(d.debtMin)} баллов`}
        </Badge>
      </div>
      <details className="text-[14px]">
        <summary className="min-h-9 cursor-pointer py-1.5 text-primary">Из чего сложились баллы</summary>
        <div className={cn(lineStack, 'mt-1')}>
          {earned.length === 0 && d.manual === 0 && <div className="py-1 text-muted-foreground">Пока ничего: баллы появятся с первой оплаченной сессией.</div>}
          {earned.map((p) => (
            <div {...lineRow('sub')} key={p.key}>
              <span className={lineLabel}>
                {p.label}
                <small>
                  {p.count} × {p.weight > 0 ? '+' : '−'}
                  {Math.abs(p.weight)} · {p.unit}
                </small>
              </span>
              <span className={cn(lineValue, p.points > 0 ? 'text-money-in' : 'text-money-out')}>{sign(p.points)}</span>
            </div>
          ))}
          {d.manual !== 0 && (
            <div {...lineRow('sub')}>
              <span className={lineLabel}>Поправки администратора</span>
              <span className={cn(lineValue, d.manual > 0 ? 'text-money-in' : 'text-money-out')}>{sign(d.manual)}</span>
            </div>
          )}
          {d.entries.slice(0, 8).map((e) => (
            <div {...lineRow('sub')} key={e.id}>
              <span className={lineLabel}>
                <small>
                  {e.reason} · {formatDateTime(e.createdAt)}
                  {e.by ? ` · ${e.by}` : ''}
                </small>
              </span>
              <span className={cn(lineValue, e.delta > 0 ? 'text-money-in' : 'text-money-out')}>{sign(e.delta)}</span>
            </div>
          ))}
        </div>
      </details>
      {can('debts.manage') && (
        <Button tone="ghost" size="sm" className="self-start" onClick={() => setAdjusting(true)}>
          Начислить или списать вручную
        </Button>
      )}
      {adjusting && (
        <AdjustSheet
          customerId={customerId}
          presets={d.presets}
          onClose={() => setAdjusting(false)}
          onDone={(r) => {
            setAdjusting(false);
            q.setData(r);
          }}
        />
      )}
    </section>
  );
}

function AdjustSheet({ customerId, presets, onClose, onDone }: { customerId: number; presets: Data['presets']; onClose: () => void; onDone: (r: Data) => void }) {
  const { run, pending } = useAction();
  const [mode, setMode] = useState<'add' | 'sub'>('add');
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const form = useFormError([
    ['delta', !(amount && amount > 0) && 'Укажите количество баллов'],
    ['reason', reason.trim().length < 2 && 'Укажите причину'],
  ]);
  async function submit() {
    if (!form.valid() || !amount) return;
    const r = await run(() => trustApi.adjust(customerId, { delta: mode === 'add' ? amount : -amount, reason: reason.trim() }), { success: 'Баллы обновлены', onError: form.handle });
    if (r) onDone(r);
  }
  return (
    <Sheet title="Поправка баллов доверия" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      {presets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <Button
              key={p.label}
              tone="ghost"
              size="sm"
              onClick={() => {
                setMode(p.points > 0 ? 'add' : 'sub');
                setAmount(Math.abs(p.points));
                setReason(p.label);
              }}
            >
              {p.label} {sign(p.points)}
            </Button>
          ))}
        </div>
      )}
      <Segmented block value={mode} onChange={setMode} options={[{ value: 'add', label: 'Начислить' }, { value: 'sub', label: 'Списать' }]} />
      <Field label="Баллов" error={form.of('delta')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Причина *" error={form.of('reason')}>
        <Input type="text" value={reason} maxLength={200} placeholder="Привёл друга" onChange={(e) => setReason(e.target.value)} />
      </Field>
      <div className="text-[13px] text-muted-foreground">Запись остаётся в журнале навсегда. Ошиблись — добавьте поправку с обратным знаком.</div>
    </Sheet>
  );
}
