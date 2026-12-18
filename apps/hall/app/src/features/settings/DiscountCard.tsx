import { createSignal, Index, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import { dayClock, moneyInput, sum, toInt } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { BonusTier, DiscountRules } from '../../shared/types';
import { Button, Card, Field, Input, MoneyInput, Note, useAction, useToast } from '../../shared/ui';

/**
 * Скидки постоянным гостям по накопленным тратам: «потратил от N сум — скидка P % на время». Считается по завершённым сессиям
 * гостя с аккаунтом с выбранной даты; запоминается в сессии вместе с тарифом. Пакеты — по настройке.
 */
export function DiscountCard() {
  const { serverNow } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [saved, setSaved] = createSignal<DiscountRules | null>(null);
  const [rows, setRows] = createSignal<Array<{ from: string; percent: string }>>([]);
  const [packages, setPackages] = createSignal(false);

  const fill = (r: DiscountRules) => {
    setSaved(r);
    setRows(r.tiers.map((t) => ({ from: moneyInput(String(t.from)), percent: String(t.percent) })));
    setPackages(r.packages);
  };
  onMount(() => void get<DiscountRules>('/discounts').then(fill).catch(() => setSaved(null)));

  const tiers = (): BonusTier[] => rows().map((r) => ({ from: toInt(r.from), percent: toInt(r.percent) }));
  const valid = () => tiers().every((t) => t.from >= 1 && t.percent >= 1 && t.percent <= 50) && new Set(tiers().map((t) => t.from)).size === tiers().length;
  const changed = () => JSON.stringify([...tiers()].sort((a, b) => a.from - b.from)) !== JSON.stringify(saved()?.tiers) || packages() !== saved()?.packages;
  const patch = (i: number, p: Partial<{ from: string; percent: string }>) => setRows((cur) => cur.map((r, k) => (k === i ? { ...r, ...p } : r)));

  const save = (extra: Partial<DiscountRules> = {}) =>
    run(async () => {
      fill(await put<DiscountRules>('/discounts', { tiers: tiers(), packages: packages(), ...extra }));
      toast.ok('Скидки сохранены');
    });

  return (
    <Show when={saved()}>
      {(s) => (
        <Card title="Скидки постоянным гостям" class="max-w-xl">
          <div class="space-y-3 p-4">
            <p class="text-sm text-muted">Чем больше гость с аккаунтом потратил на время, тем дешевле час. Скидка показывается в карточке гостя и применяется к цене и к «по сумме».</p>
            <Show when={rows().length === 0}>
              <Note>Сейчас скидок нет.</Note>
            </Show>
            <div class="space-y-2">
              <Index each={rows()}>
                {(r, i) => (
                  <div class="grid grid-cols-[1.6fr_1fr_auto] items-end gap-2">
                    <Field label={i === 0 ? 'Потратил от' : ''}>
                      <MoneyInput value={r().from} onChange={(v) => patch(i, { from: v })} placeholder="500 000" aria-label="Потратил от" />
                    </Field>
                    <Field label={i === 0 ? 'Скидка, %' : ''}>
                      <Input inputMode="numeric" class="num" value={r().percent} onValue={(v) => patch(i, { percent: v.replace(/\D/g, '').slice(0, 2) })} placeholder="5" aria-label="Скидка, процентов" />
                    </Field>
                    <Button variant="ghost" class="px-3" aria-label="Убрать ступень" onClick={() => setRows((cur) => cur.filter((_, k) => k !== i))}>
                      ✕
                    </Button>
                  </div>
                )}
              </Index>
            </div>
            <Show when={rows().length > 0 && !valid()}>
              <div class="text-[13px] text-out">Сумма — больше нуля и без повторов, скидка — от 1 до 50 %.</div>
            </Show>
            <label class="flex min-h-10 cursor-pointer items-center gap-3">
              <input type="checkbox" class="size-5 accent-[var(--accent)]" checked={packages()} onChange={(e) => setPackages(e.currentTarget.checked)} />
              <span class="text-sm">Скидка действует и на пакеты (ночь, 3 часа…)</span>
            </label>
            <div class="flex flex-wrap items-center gap-2">
              <Show when={rows().length < 8}>
                <Button size="sm" onClick={() => setRows((cur) => [...cur, { from: '', percent: '' }])}>
                  Добавить ступень
                </Button>
              </Show>
              <Button size="sm" variant="primary" disabled={!valid() || !changed()} busy={busy()} onClick={() => void save()}>
                Сохранить
              </Button>
            </div>
            <div class="border-t border-border pt-3 text-[13px] text-muted">
              Траты считаются {s().since === null ? 'за всё время' : `с ${dayClock(s().since!)}`}.{' '}
              <button type="button" class="font-semibold text-accent underline" disabled={busy()} onClick={() => void save({ since: serverNow() })}>
                Начать счёт заново с сегодняшнего дня
              </button>
              <Show when={s().since !== null}>
                {' · '}
                <button type="button" class="font-semibold text-accent underline" disabled={busy()} onClick={() => void save({ since: null })}>
                  Считать за всё время
                </button>
              </Show>
              <Show when={tiers().length > 0 && valid()}>
                <div class="mt-1">
                  Пример: потратил {sum(tiers()[0].from)} — час на {tiers()[0].percent}% дешевле.
                </div>
              </Show>
            </div>
          </div>
        </Card>
      )}
    </Show>
  );
}
