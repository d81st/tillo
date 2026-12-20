/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { ALWAYS_ON } from '../../../shared/modules';
import type { IconName } from '../../../shared/icons';
import type { ModuleKey } from '../../../shared/types';
import { Icon } from '../../../solid/shared/icons.solid';
import { Link } from '../../../solid/shared/Link.solid';
import { Card } from '../../../solid/components/ui/parts.solid';
import { Switch, itemSub, itemTitle, useConfirm } from '../../../solid/shared/ui';
import { moduleNames, pickerGrid, pickerGroups, requirementsOf, tileClass, tileIconClass, toggleModule, type Direction } from '../settings.modules';

/**
 * Все модули на одном экране: постоянные — с замком, остальные — переключатели.
 * Направления — только те, что бывают в одном заведении с этой отраслью; другие — отдельным бизнесом.
 * Связанные модули включаются и выключаются вместе (settings.modules.ts).
 */
export default function ModulesPicker(props: {
  value: ModuleKey[];
  onChange: (v: ModuleKey[]) => void;
  disabled?: boolean;
  industry: string;
  /** Ссылка «Все мои бизнесы» — не на первом входе, где бизнес ещё не создан до конца */
  showBusinessesLink?: boolean;
}) {
  const confirm = useConfirm();
  const groups = () => pickerGroups(props.value, props.industry);
  const toggle = async (k: ModuleKey, on: boolean) => {
    const next = await toggleModule(props.value, k, on, confirm);
    if (next) props.onChange(next);
  };
  const tile = (m: Direction) => {
    const req = requirementsOf(m.key);
    const on = () => props.value.includes(m.key);
    return (
      <div class={tileClass(on())}>
        <span class={tileIconClass(on())} aria-hidden="true">
          <Icon name={m.icon as IconName} size={20} />
        </span>
        <div class="min-w-0 flex-1">
          <Switch checked={on()} disabled={props.disabled} onChange={(v) => void toggle(m.key, v)} label={m.label} description={m.description} />
          <Show when={req.length > 0}>
            <div class={`mt-1 flex items-center gap-1 text-[12px] ${req.every((r) => props.value.includes(r)) ? 'text-muted-foreground' : 'text-money-debt'}`}>
              <Icon name="chevronRight" size={16} /> Работает вместе с {req.length > 1 ? 'модулями' : 'модулем'} {moduleNames(req)}
              {on() ? '' : ' — включится сам'}
            </div>
          </Show>
        </div>
      </div>
    );
  };
  return (
    <div class="flex flex-col gap-2.5">
      <Card class="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Всегда включены</b>
        <div class="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4 gap-y-2">
          <For each={ALWAYS_ON}>
            {(m) => (
              <div class="flex min-w-0 items-start gap-2.5 py-1.5">
                <Icon name={m.icon as IconName} size={20} class="mt-0.5 flex-none text-muted-foreground" />
                <div class="min-w-0 flex-1">
                  <div class={itemTitle}>{m.label}</div>
                  <div class={itemSub}>{m.description}</div>
                </div>
                <Icon name="lock" size={16} class="flex-none text-faint" />
              </div>
            )}
          </For>
        </div>
      </Card>
      <Card class="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Направления</b>
        <div class="text-[13px] text-muted-foreground">Чем занимается заведение. Касса, клиенты и отчёт — общие для включённых направлений.</div>
        <div class={pickerGrid}>
          <For each={groups().directions}>{tile}</For>
        </div>
        <Show when={groups().others.length > 0}>
          <div class="flex items-start gap-2 rounded-[var(--radius-sm)] bg-surface-2 px-3 py-2.5 text-[13px] text-muted-foreground">
            <Icon name="info" size={16} class="mt-0.5 flex-none" />
            <span>
              {moduleNames(groups().others)} — отдельные заведения со своей кассой и сотрудниками. Для них создайте отдельный бизнес
              <Show when={props.showBusinessesLink !== false} fallback=" после настройки этого">
                {' '}в{' '}
                <Link to="/businesses" class="text-primary underline-offset-2 hover:underline">
                  «Все мои бизнесы»
                </Link>
              </Show>
              .
            </span>
          </div>
        </Show>
      </Card>
      <Card class="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Инструменты</b>
        <div class="text-[13px] text-muted-foreground">Включаются в любом бизнесе и работают вместе с направлениями.</div>
        <div class={pickerGrid}>
          <For each={groups().tools}>{tile}</For>
        </div>
      </Card>
    </div>
  );
}
