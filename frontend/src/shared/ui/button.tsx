import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Button as UiButton, type ButtonProps as UiButtonProps } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from '../icons';
import { buttonLabel, iconBtn, spinner } from './classes';

export { iconBtn, spinner } from './classes';

export type Tone = 'primary' | 'success' | 'danger' | 'warning' | 'secondary' | 'ghost';
const TONE_VARIANT: Record<Tone, UiButtonProps['variant']> = {
  primary: 'primary',
  success: 'success',
  danger: 'destructive',
  warning: 'warning',
  secondary: 'secondary',
  ghost: 'ghost',
};

/** Кнопка проекта поверх shadcn Button: тон, значок слева, загрузка (крутилка и блокировка) */
export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    tone?: Tone;
    loading?: boolean;
    icon?: IconName;
    block?: boolean;
    size?: 'sm' | 'md' | 'lg';
  }
>(({ tone = 'secondary', loading, icon, block, size, children, disabled, ...rest }, ref) => (
  <UiButton
    ref={ref}
    variant={TONE_VARIANT[tone]}
    size={size === 'sm' || size === 'lg' ? size : 'default'}
    block={!!block}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    {...rest}
  >
    {loading ? <span className={spinner} aria-hidden /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 20} /> : null}
    {children !== undefined && children !== null && children !== false && <span className={buttonLabel}>{children}</span>}
  </UiButton>
));
Button.displayName = 'Button';


export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: 16 | 20 | 24 }>(
  ({ icon, label, className, size = 20, ...rest }, ref) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <button ref={ref} type="button" data-slot="icon-button" className={cn(iconBtn, className)} aria-label={label} {...rest}>
          <Icon name={icon} size={size} />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  ),
);
IconButton.displayName = 'IconButton';
