import { createSignal, Index, Show } from 'solid-js';
import { put } from '../../shared/api';
import { bonusOf, moneyInput, sum, toInt } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { BonusTier } from '../../shared/types';
import { Button, Card, Field, Input, MoneyInput, Note, useAction, useToast } from '../../shared/ui';

/**
 * Бонус за пополнение баланса: «от такой-то суммы — столько-то процентов сверху». Бонус — подаренное время:
 * гость тратит его на игру, деньгами он не выдаётся. Считает его касса, кассир бонус не вводит.
 */
export function BonusCard() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const saved = () => data()?.bonusTiers ?? [];
  const [rows, setRows] = createSignal(saved().map((t) => ({ from: moneyInput(String(t.from)), percent: String(t.percent) })));

  const tiers = (): BonusTier[] => rows().map((r) => ({ from: toInt(r.from), percent: toInt(r.percent) }));
  const valid = () => tiers().every((t) => t.from >= 1 && t.percent >= 1 && t.percent <= 100) && new Set(tiers().map((t) => t.from)).size === tiers().length;
  // Тарифы из опроса зала — прокси хранилища; сравниваем как простые данные
  const changed = () => JSON.stringify([...tiers()].sort((a, b) => a.from - b.from)) !== JSON.stringify(saved().map((t) => ({ from: t.from, percent: t.percent })));
  const patch = (i: number, p: Partial<{ from: string; percent: string }>) => setRows((cur) => cur.map((r, k) => (k === i ? { ...r, ...p } : r)));

  const save = () =>
    run(async () => {
      const t = tiers();
      await put('/bonus', { tiers: t });
      toast.ok(t.length ? 'Правила бонуса сохранены' : 'Бонус за пополнение выключен');
      await refresh();
    });

  return (
    <Card title="Бонус за пополнение баланса">
      <div class="space-y-3 p-4">
        <p class="text-sm text-muted">Гость кладёт на баланс больше — получает сверху подаренное время. Бонус тратится на игру первым, деньгами не выдаётся и в кассу смены не попадает.</p>
        <Show when={rows().length === 0}>
          <Note>Сейчас бонуса нет: на баланс ложится ровно столько, сколько гость внёс.</Note>
        </Show>
        <div class="space-y-2">
          <Index each={rows()}>
            {(r, i) => (
              <div class="grid grid-cols-[1.6fr_1fr_auto] items-end gap-2">
                <Field label={i === 0 ? 'Пополнение от' : ''}>
                  <MoneyInput value={r().from} onChange={(v) => patch(i, { from: v })} placeholder="50 000" aria-label="Пополнение от" />
                </Field>
                <Field label={i === 0 ? 'Бонус, %' : ''}>
                  <Input inputMode="numeric" class="num" value={r().percent} onValue={(v) => patch(i, { percent: v.replace(/\D/g, '').slice(0, 3) })} placeholder="10" aria-label="Бонус, процентов" />
                </Field>
                <Button variant="ghost" class="px-3" aria-label="Убрать ступень" onClick={() => setRows((cur) => cur.filter((_, k) => k !== i))}>
                  ✕
                </Button>
              </div>
            )}
          </Index>
        </div>
        <Show when={rows().length > 0 && !valid()}>
          <div class="text-[13px] text-out">Сумма — больше нуля и без повторов, процент — от 1 до 100.</div>
        </Show>
        <Show when={valid() && tiers().length > 0}>
          <Note>
            {[...tiers()]
              .sort((a, b) => a.from - b.from)
              .map((t) => `пополнил на ${sum(t.from)} — на балансе ${sum(t.from + bonusOf(tiers(), t.from))}`)
              .join('; ')}
            .
          </Note>
        </Show>
        <div class="flex flex-wrap gap-2">
          <Show when={rows().length < 5}>
            <Button size="sm" onClick={() => setRows((cur) => [...cur, { from: '', percent: '' }])}>
              Добавить ступень
            </Button>
          </Show>
          <Button size="sm" variant="primary" disabled={!valid() || !changed()} busy={busy()} onClick={() => void save()}>
            Сохранить
          </Button>
        </div>
      </div>
    </Card>
  );
}
