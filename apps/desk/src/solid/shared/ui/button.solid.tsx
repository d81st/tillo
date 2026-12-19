/** @jsxImportSource solid-js */
import { Show, splitProps, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { Button as UiButton } from '../../components/ui/button.solid';
import { Tooltip } from '../../components/ui/tooltip.solid';
import { buttonLabel, iconBtn, spinner } from '../../../shared/ui/classes';
import { Icon, type IconName } from '../icons.solid';

export type Tone = 'primary' | 'success' | 'danger' | 'warning' | 'secondary' | 'ghost';
const TONE_VARIANT = { primary: 'primary', success: 'success', danger: 'destructive', warning: 'warning', secondary: 'secondary', ghost: 'ghost' } as const;

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: Tone;
  loading?: boolean;
  icon?: IconName;
  block?: boolean;
  size?: 'sm' | 'md' | 'lg';
};

/** Кнопка проекта (как shared/ui/button.tsx): тон, значок слева, загрузка (крутилка и блокировка) */
export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['tone', 'loading', 'icon', 'block', 'size', 'children', 'disabled']);
  const has = () => local.children !== undefined && local.children !== null && local.children !== false;
  return (
    <UiButton
      variant={TONE_VARIANT[local.tone ?? 'secondary']}
      size={local.size === 'sm' || local.size === 'lg' ? local.size : 'default'}
      block={!!local.block}
      disabled={local.disabled || local.loading}
      aria-busy={local.loading || undefined}
      {...rest}
    >
      <Show when={local.loading} fallback={local.icon ? <Icon name={local.icon} size={local.size === 'sm' ? 16 : 20} /> : null}>
        <span class={spinner} aria-hidden="true" />
      </Show>
      <Show when={has()}>
        <span class={buttonLabel}>{local.children}</span>
      </Show>
    </UiButton>
  );
}

/** Квадратная кнопка-значок с подсказкой: крестик, меню «⋯», показать пароль */
export function IconButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: 16 | 20 | 24 }) {
  const [local, rest] = splitProps(props, ['icon', 'label', 'class', 'size']);
  return (
    <Tooltip
      label={local.label}
      triggerProps={rest}
      trigger={(tip) => (
        <button {...tip} type="button" data-slot="icon-button" class={cn(iconBtn, local.class)} aria-label={local.label}>
          <Icon name={local.icon} size={local.size ?? 20} />
        </button>
      )}
    />
  );
}
