/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { errorMessage } from '../../../shared/api';
import { formatNumber, plural } from '../../../shared/format';
import { MONEY_TOPICS } from '../../../shared/live.topics';
import { useAuth } from '../../../solid/shared/auth';
import { createAutosaveForm } from '../../../solid/shared/autosave';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Field, NumberStepper, Skeleton, Switch, formRow, useFormError, useToast } from '../../../solid/shared/ui';
import * as loyaltyApi from '../loyalty.api';

interface Settings {
  on: boolean;
  earnPct: number;
  maxRedeemPct: number;
  outstanding: number;
  customers: number;
  group?: string | null;
}
interface Form {
  on: boolean;
  earn: string;
  max: string;
}

/**
 * Программа лояльности (как LoyaltySettingsCard.tsx): включить, процент начисления, какую часть счёта можно оплатить
 * баллами. Сохраняется само через секунду после изменения, если всё верно.
 * Живые данные: правила, изменённые в другом окне (тема loyalty), и баллы клиентов после каждой оплаты — сами.
 */
export default function LoyaltySettingsCard() {
  const { can, user } = useAuth();
  const toast = useToast();
  const a = createAutosaveForm<Settings, Form>({
    fetch: () => loyaltyApi.settings<Settings>(),
    topics: ['loyalty', 'customers', ...MONEY_TOPICS],
    toForm: (d) => ({ on: d.on, earn: String(d.earnPct || 3), max: String(d.maxRedeemPct) }),
    ready: (): boolean => edit() && form.valid(),
    save: async (f): Promise<Settings> => {
      const r: Settings = await loyaltyApi.saveSettings<Settings>({ on: f.on, earnPct: earnN() || 0, maxRedeemPct: Number(f.max) || 0 });
      toast.success('Настройки сохранены');
      return r;
    },
    onError: (e) => {
      if (!form.handle(e)) toast.error(errorMessage(e));
    },
  });
  // Общие баллы группы: правила одни на группу, меняет владелец
  const edit = (): boolean => can('settings.manage') && (!a.q.data()?.group || user()?.role === 'owner');
  const earnN = (): number => Number((a.form()?.earn ?? '').replace(',', '.'));
  const form = useFormError(() => [
    ['earnPct', !!a.form()?.on && (!(earnN() > 0) || earnN() > 30) && 'Процент — от 0,1 до 30'],
    ['maxRedeemPct', (Number(a.form()?.max) < 0 || Number(a.form()?.max) > 100) && 'Доля — от 0 до 100%'],
  ]);
  return (
    <Card as="section" class="flex flex-col gap-2.5">
      <CardTitle>
        <Icon name="gift" size={20} /> Бонусы клиентам
      </CardTitle>
      <Show when={a.q.data() && a.form()} fallback={<Skeleton lines={2} />}>
        <div class="text-[14px] text-muted-foreground">
          Клиент получает баллы с каждой оплаты деньгами и тратит их частью следующего счёта. 1 балл = 1 сум. Баллы общие для всех направлений бизнеса.
        </div>
        <Show when={a.q.data()!.group}>
          <div class="rounded-md bg-surface-2 px-3 py-2 text-[13px]">
            Баллы общие в группе «{a.q.data()!.group}»: клиент копит и тратит их во всех её бизнесах (по телефону). Правила одни на группу — меняет владелец.
          </div>
        </Show>
        <Switch checked={a.form()!.on} onChange={(v) => a.set({ on: v })} disabled={!edit()} label="Начислять и списывать баллы" />
        <Show when={a.form()!.on}>
          <div class={formRow}>
            <Field label="Начислять, % от оплаты" error={form.of('earnPct')} hint={earnN() > 0 ? `С чека 100 000 — ${formatNumber(Math.floor(1000 * earnN()))} баллов` : undefined}>
              <NumberStepper value={a.form()!.earn} onChange={(v) => a.set({ earn: v })} min={0} max={30} step={1} suffix="%" label="Процент начисления" disabled={!edit()} />
            </Field>
            <Field label="Оплатить баллами, до % счёта" error={form.of('maxRedeemPct')}>
              <NumberStepper value={a.form()!.max} onChange={(v) => a.set({ max: v })} min={0} max={100} step={10} suffix="%" label="Доля счёта баллами" disabled={!edit()} />
            </Field>
          </div>
        </Show>
        <Show when={a.q.data()!.outstanding > 0}>
          <div class="text-[13px] text-muted-foreground">
            Сейчас у {a.q.data()!.customers} {plural(a.q.data()!.customers, 'клиента', 'клиентов', 'клиентов')} {formatNumber(a.q.data()!.outstanding)} баллов — это будущие скидки.
          </div>
        </Show>
        <Show when={a.status() === 'saving'}>
          <div class="text-[13px] text-muted-foreground">Сохраняем…</div>
        </Show>
      </Show>
    </Card>
  );
}
