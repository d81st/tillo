import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/** Значок-метка shadcn в нашем оформлении: пилюля с мягкой заливкой цвета */
const badgeCva = cva(
  'inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 py-[3px] text-[12px] font-bold tracking-[0.01em] whitespace-nowrap text-muted-foreground',
  {
    variants: {
      variant: {
        neutral: '',
        success: 'bg-[var(--in-soft)] text-money-in',
        danger: 'bg-[var(--out-soft)] text-money-out',
        warning: 'bg-[var(--debt-soft)] text-money-debt',
        info: 'bg-[var(--card-soft)] text-money-card',
        accent: 'bg-[var(--accent-soft)] text-primary',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

/** Классы бейджа для своего элемента; через cn, как у кнопки */
export const badgeVariants = (props?: Parameters<typeof badgeCva>[0]) => cn(badgeCva(props));

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeCva> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span data-slot="badge" className={cn(badgeCva({ variant }), className)} {...props} />;
}
