import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/** Плашка-пояснение shadcn (Alert): жёлтая — предупреждение, синяя — подсказка, красная — запрет */
const alertVariants = cva('flex items-start gap-2.5 rounded-md px-3 py-2.5 text-[14px] [&_.icon]:mt-px', {
  variants: {
    variant: {
      warning: 'bg-[var(--debt-soft)] text-money-debt [&>span]:text-foreground',
      info: 'bg-[var(--accent-soft)]',
      danger: 'bg-[var(--out-soft)] [&_.icon]:text-money-out',
    },
  },
  defaultVariants: { variant: 'info' },
});

export const Alert = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>>(
  ({ className, variant, ...props }, ref) => <div ref={ref} role="alert" data-slot="alert" data-variant={variant ?? 'info'} className={cn(alertVariants({ variant }), className)} {...props} />,
);
Alert.displayName = 'Alert';
