import * as React from 'react';
import type { VariantProps } from 'class-variance-authority';
import { badgeCva } from './classes';
import { cn } from '@/lib/utils';

/** Значок-метка shadcn в нашем оформлении: пилюля с мягкой заливкой цвета (классы — classes.ts) */
export { badgeVariants } from './classes';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeCva> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span data-slot="badge" className={cn(badgeCva({ variant }), className)} {...props} />;
}
