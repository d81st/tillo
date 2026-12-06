import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/** Наведение на залитую кнопку — чуть ярче (только где есть мышь) */
const brighter = 'not-disabled:hover:[filter:brightness(1.08)]';

/**
 * Кнопка shadcn в нашем оформлении: плотная, с откликом на нажатие и мягким свечением у главных.
 * asChild — отрисовать стилем кнопки ссылку или другой элемент (например, <a href="tel:…">).
 * data-slot="button" — чтобы родитель мог подстроить кнопки внутри себя: [&_[data-slot=button]]:…
 */
const buttonCva = cva(
  [
    'inline-flex min-h-[var(--tap)] items-center justify-center gap-2 rounded-md border border-transparent px-4 text-[15px] font-bold tracking-[0.005em] whitespace-nowrap select-none',
    '[transition:filter_0.15s,background_0.15s,transform_0.12s_var(--ease),box-shadow_0.2s] motion-reduce:transition-none',
    'not-disabled:active:[filter:brightness(1.15)] not-disabled:active:[transform:scale(0.97)] disabled:cursor-not-allowed disabled:opacity-50',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
  ],
  {
    variants: {
      variant: {
        primary: ['bg-primary text-white shadow-[0_8px_24px_-12px_rgba(79,140,255,0.9)]', brighter],
        success: ['bg-money-in text-[#052412] shadow-[0_8px_24px_-12px_rgba(52,194,111,0.8)] in-data-[theme=light]:text-white', brighter],
        destructive: ['bg-money-out text-white shadow-[0_8px_24px_-12px_rgba(255,93,93,0.8)]', brighter],
        warning: ['bg-money-debt text-[#1b1300] in-data-[theme=light]:text-white', brighter],
        secondary: 'border-border bg-surface-2 text-foreground not-disabled:hover:border-border-strong not-disabled:hover:bg-surface-3',
        ghost: 'px-2.5 text-muted-foreground not-disabled:hover:bg-surface-2 not-disabled:hover:text-foreground',
      },
      size: {
        default: '',
        sm: 'min-h-10 px-3 text-[14px] lg:min-h-9',
        lg: 'min-h-[52px] text-[16px]',
      },
      block: { true: 'w-full', false: '' },
    },
    defaultVariants: { variant: 'secondary', size: 'default', block: false },
  },
);

/** Классы кнопки; через cn, чтобы размер (sm/lg) перебивал базовую высоту и отступы и без компонента */
export const buttonVariants = (props?: Parameters<typeof buttonCva>[0]) => cn(buttonCva(props));

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonCva> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, block, asChild = false, type, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp ref={ref} data-slot="button" type={asChild ? undefined : (type ?? 'button')} className={cn(buttonCva({ variant, size, block }), className)} {...props} />
  );
});
Button.displayName = 'Button';
