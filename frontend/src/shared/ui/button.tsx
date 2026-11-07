import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Button as UiButton, type ButtonProps as UiButtonProps } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from '../icons';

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
    {children !== undefined && children !== null && children !== false && <span className="overflow-hidden text-ellipsis">{children}</span>}
  </UiButton>
));
Button.displayName = 'Button';

/** Круглая крутилка загрузки цветом текста */
export const spinner = 'size-[18px] animate-spinner rounded-full border-2 border-current border-r-transparent';
/** Квадратная кнопка-значок: крестик, меню «⋯», показать пароль */
export const iconBtn =
  'grid size-[var(--tap)] shrink-0 place-items-center rounded-md text-muted-foreground active:bg-surface-2 active:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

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
