/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime, formatNumber } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, Field, MoneyInput, Segmented, Sheet, SheetActions, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../solid/shared/ui';
import * as loyaltyApi from '../loyalty.api';

const KIND: Record<string, string> = { earn: 'Начислено', redeem: 'Списано', adjust: 'Поправка' };

/**
 * Баллы в карточке клиента (как CustomerPoints.tsx): баланс, история, ручная поправка. Живые (тема loyalty и оплаты):
 * начисление за оплату на кассе видно в открытой карточке сразу.
 */
export default function CustomerPoints(props: { customerId: number }) {
  const { can } = useAuth();
  const q = createLiveQuery({ source: () => props.customerId, fetch: (id) => loyaltyApi.customer(id), topics: ['loyalty', 'sessions', 'sales', 'salon', 'cafe', 'hotel', 'shop'] });
  const [adjusting, setAdjusting] = createSignal(false);
  const d = () => q.data();
  return (
    <Show when={d() && (d()!.on || d()!.balance !== 0 || d()!.entries.length > 0)}>
      <section class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <b>Бонусы</b>
          <span class="font-mono text-[18px] font-bold tabular-nums">{formatNumber(d()!.balance)} баллов</span>
        </div>
        <Show when={d()!.entries.length > 0}>
          <div class={lineStack}>
            <For each={d()!.entries.slice(0, 8)}>
              {(e) => (
                <div {...lineRow('sub')}>
                  <span class={lineLabel}>
                    {KIND[e.kind] ?? e.kind}
                    <small>
                      {e.reason} · {formatDateTime(e.createdAt)}
                    </small>
                  </span>
                  <span class={cn(lineValue, e.delta > 0 ? 'text-money-in' : 'text-money-out')}>
                    {e.delta > 0 ? '+' : '−'}
                    {formatNumber(Math.abs(e.delta))}
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
        <Show when={can('settings.manage')}>
          <Button tone="ghost" size="sm" class="self-start" onClick={() => setAdjusting(true)}>
            Начислить или списать вручную
          </Button>
        </Show>
        <Show when={adjusting()}>
          <AdjustSheet
            customerId={props.customerId}
            balance={d()!.balance}
            onClose={() => setAdjusting(false)}
            onDone={() => {
              setAdjusting(false);
              void q.refresh();
            }}
          />
        </Show>
      </section>
    </Show>
  );
}

function AdjustSheet(props: { customerId: number; balance: number; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [mode, setMode] = createSignal<'add' | 'sub'>('add');
  const [amount, setAmount] = createSignal<number | null>(null);
  const [reason, setReason] = createSignal('');
  const form = useFormError(() => [
    ['delta', !(amount() && amount()! > 0) ? 'Укажите количество баллов' : mode() === 'sub' && amount()! > props.balance && `На счету ${formatNumber(props.balance)}`],
    ['reason', reason().trim().length < 2 && 'Укажите причину'],
  ]);
  async function submit() {
    const a = amount();
    if (!form.valid() || !a) return;
    const r = await run(() => loyaltyApi.adjust(props.customerId, { delta: mode() === 'add' ? a : -a, reason: reason().trim() }), { success: 'Баллы обновлены', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet title="Поправка баллов" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={() => void submit()} loading={pending()} />}>
      <Segmented
        block
        value={mode()}
        onChange={setMode}
        options={[
          { value: 'add', label: 'Начислить' },
          { value: 'sub', label: 'Списать' },
        ]}
      />
      <Field label="Баллов" error={form.of('delta')}>
        <MoneyInput value={amount()} onChange={setAmount} />
      </Field>
      <Field label="Причина *" error={form.of('reason')}>
        <Input type="text" value={reason()} maxLength={200} placeholder="Подарок на день рождения" onInput={(e) => setReason(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
