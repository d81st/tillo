import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime, formatNumber, plural } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Input, Progress } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, Field, MoneyInput, Segmented, Sheet, SheetActions, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../solid/shared/ui';
import { rpc } from '../../../shared/rpc';

/** Баллы клиента — как их отдаёт сервер (rpc.trust.customer) */
type Data = Awaited<ReturnType<typeof rpc.trust.customer>>;

const sign = (n: number) => `${n > 0 ? '+' : '−'}${formatNumber(Math.abs(n))}`;

/**
 * Баллы доверия в карточке клиента (как CustomerTrust.tsx): уровень, сколько до следующего, открыт ли долг, из чего
 * сложились баллы. Пока программа у бизнеса выключена — ничего не показывает. Живые (темы trust, debts, sessions):
 * оплаченная сессия или возврат долга меняют баллы в открытой карточке сразу.
 */
export default function CustomerTrust(props: { customerId: number }) {
  const { can } = useAuth();
  const q = createLiveQuery({ source: () => props.customerId, fetch: (id) => rpc.trust.customer({ id }), topics: ['trust', 'debts', 'sessions'] });
  const [adjusting, setAdjusting] = createSignal(false);
  const d = () => q.data();
  return (
    <Show when={d()?.on && d()}>
      {(x) => {
        const prev = () => x().levels[x().levelIndex]?.min ?? 0;
        const next = () => x().levels[x().levelIndex + 1];
        const pct = () => (next() ? Math.max(0, Math.min(100, Math.round(((x().points - prev()) / (next()!.min - prev())) * 100))) : 100);
        const earned = () => x().parts.filter((p) => p.count !== 0 && p.points !== 0);
        return (
          <section class="flex flex-col gap-2.5 rounded-lg border border-border bg-surface-2 p-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="flex items-center gap-2 font-bold">
                <Icon name="shield" size={20} /> Доверие: {x().level}
              </span>
              <span class="font-mono text-[18px] font-bold tabular-nums">
                {formatNumber(x().points)} {plural(x().points, 'балл', 'балла', 'баллов')}
              </span>
            </div>
            <Progress value={pct()} />
            <div class="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted-foreground">
              <span>{x().nextLevel && x().toNext !== null ? `до «${x().nextLevel}» ещё ${formatNumber(Math.max(0, x().toNext!))}` : 'высший уровень'}</span>
              <Badge tone={x().debtOpen ? 'success' : 'neutral'} icon={x().debtOpen ? 'check' : 'lock'}>
                {x().debtOpen ? 'в долг можно' : `в долг с ${formatNumber(x().debtMin)} баллов`}
              </Badge>
            </div>
            <details class="text-[14px]">
              <summary class="min-h-9 cursor-pointer py-1.5 text-primary">Из чего сложились баллы</summary>
              <div class={cn(lineStack, 'mt-1')}>
                <Show when={earned().length === 0 && x().manual === 0}>
                  <div class="py-1 text-muted-foreground">Пока ничего: баллы появятся с первой оплаченной сессией.</div>
                </Show>
                <For each={earned()}>
                  {(p) => (
                    <div {...lineRow('sub')}>
                      <span class={lineLabel}>
                        {p.label}
                        <small>
                          {p.count} × {p.weight > 0 ? '+' : '−'}
                          {Math.abs(p.weight)} · {p.unit}
                        </small>
                      </span>
                      <span class={cn(lineValue, p.points > 0 ? 'text-money-in' : 'text-money-out')}>{sign(p.points)}</span>
                    </div>
                  )}
                </For>
                <Show when={x().manual !== 0}>
                  <div {...lineRow('sub')}>
                    <span class={lineLabel}>Поправки администратора</span>
                    <span class={cn(lineValue, x().manual > 0 ? 'text-money-in' : 'text-money-out')}>{sign(x().manual)}</span>
                  </div>
                </Show>
                <For each={x().entries.slice(0, 8)}>
                  {(e) => (
                    <div {...lineRow('sub')}>
                      <span class={lineLabel}>
                        <small>
                          {e.reason} · {formatDateTime(e.createdAt)}
                          {e.by ? ` · ${e.by}` : ''}
                        </small>
                      </span>
                      <span class={cn(lineValue, e.delta > 0 ? 'text-money-in' : 'text-money-out')}>{sign(e.delta)}</span>
                    </div>
                  )}
                </For>
              </div>
            </details>
            <Show when={can('debts.manage')}>
              <Button tone="ghost" size="sm" class="self-start" onClick={() => setAdjusting(true)}>
                Начислить или списать вручную
              </Button>
            </Show>
            <Show when={adjusting()}>
              <AdjustSheet
                customerId={props.customerId}
                presets={x().presets}
                onClose={() => setAdjusting(false)}
                onDone={(r) => {
                  setAdjusting(false);
                  q.setData(r);
                }}
              />
            </Show>
          </section>
        );
      }}
    </Show>
  );
}

function AdjustSheet(props: { customerId: number; presets: Data['presets']; onClose: () => void; onDone: (r: Data) => void }) {
  const { run, pending } = useAction();
  const [mode, setMode] = createSignal<'add' | 'sub'>('add');
  const [amount, setAmount] = createSignal<number | null>(null);
  const [reason, setReason] = createSignal('');
  const form = useFormError(() => [
    ['delta', !(amount() && amount()! > 0) && 'Укажите количество баллов'],
    ['reason', reason().trim().length < 2 && 'Укажите причину'],
  ]);
  async function submit() {
    const a = amount();
    if (!form.valid() || !a) return;
    const r = await run(() => rpc.trust.adjust({ id: props.customerId, delta: mode() === 'add' ? a : -a, reason: reason().trim() }), { success: 'Баллы обновлены', onError: form.handle });
    if (r) props.onDone(r);
  }
  return (
    <Sheet title="Поправка баллов доверия" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={() => void submit()} loading={pending()} />}>
      <Show when={props.presets.length > 0}>
        <div class="flex flex-wrap gap-2">
          <For each={props.presets}>
            {(p) => (
              <Button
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
            )}
          </For>
        </div>
      </Show>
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
        <Input type="text" value={reason()} maxLength={200} placeholder="Привёл друга" onInput={(e) => setReason(e.currentTarget.value)} />
      </Field>
      <div class="text-[13px] text-muted-foreground">Запись остаётся в журнале навсегда. Ошиблись — добавьте поправку с обратным знаком.</div>
    </Sheet>
  );
}
