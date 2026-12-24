import { mergeProps, Show, splitProps, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { Button as UiButton } from '../../components/ui/button.solid';
import { Tooltip } from '../../components/ui/tooltip.solid';
import { buttonLabel, iconBtn } from '../../../shared/ui/classes';
import { Icon, type IconName } from '../icons.solid';
import { createPress, createSteady } from './wait.solid';

export type Tone = 'primary' | 'success' | 'danger' | 'warning' | 'secondary' | 'ghost';
const TONE_VARIANT = { primary: 'primary', success: 'success', danger: 'destructive', warning: 'warning', secondary: 'secondary', ghost: 'ghost' } as const;

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: Tone;
  loading?: boolean;
  icon?: IconName;
  block?: boolean;
  size?: 'sm' | 'md' | 'lg';
};

/**
 * Кнопка проекта: тон, значок слева и свой ход — линия по нижнему краю, ширина и подпись не меняются (глава 73). Ход видно, когда onClick вернул
 * обещание или передан loading; второй раз в это время не нажать. Нажатие само кнопку не выключает: фокус остаётся на ней.
 */
export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['tone', 'loading', 'icon', 'block', 'size', 'children', 'disabled', 'onClick', 'class']);
  const press = createPress(() => local.onClick);
  const busy = createSteady(() => !!local.loading || press.working());
  const has = () => local.children !== undefined && local.children !== null && local.children !== false;
  return (
    <UiButton
      variant={TONE_VARIANT[local.tone ?? 'secondary']}
      size={local.size === 'sm' || local.size === 'lg' ? local.size : 'default'}
      block={!!local.block}
      disabled={local.disabled || local.loading}
      aria-busy={busy() || undefined}
      class={cn((local.loading || press.working()) && 'cursor-progress! opacity-100!', busy() && 'is-busy', local.class)}
      onClick={press.click}
      {...rest}
    >
      <Show when={local.icon}>
        <Icon name={local.icon!} size={local.size === 'sm' ? 16 : 20} />
      </Show>
      <Show when={has()}>
        <span class={buttonLabel}>{local.children}</span>
      </Show>
    </UiButton>
  );
}

/** Квадратная кнопка-значок с подсказкой: крестик, меню «⋯», показать пароль */
export function IconButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: 16 | 20 | 24 }) {
  const [local, rest] = splitProps(props, ['icon', 'label', 'class', 'size', 'onClick']);
  const press = createPress(() => local.onClick);
  const busy = createSteady(press.working);
  return (
    <Tooltip
      label={local.label}
      triggerProps={mergeProps(rest, { onClick: press.click })}
      trigger={(tip) => (
        <button {...tip} type="button" data-slot="icon-button" class={cn(iconBtn, busy() && 'is-busy', local.class)} aria-label={local.label} aria-busy={busy() || undefined}>
          <Icon name={local.icon} size={local.size ?? 20} />
        </button>
      )}
    />
  );
}
