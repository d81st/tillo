import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Кнопка shadcn в нашем оформлении: варианты дают классы .btn-* из styles.css.
 * asChild — отрисовать стилем кнопки ссылку или другой элемент (например, <a href="tel:…">).
 */
export const buttonVariants = cva('btn', {
  variants: {
    variant: {
      primary: 'btn-primary',
      success: 'btn-success',
      destructive: 'btn-danger',
      warning: 'btn-warning',
      secondary: 'btn-secondary',
      ghost: 'btn-ghost',
    },
    size: {
      default: '',
      sm: 'btn-sm',
      lg: 'btn-lg',
    },
    block: { true: 'btn-block', false: '' },
  },
  defaultVariants: { variant: 'secondary', size: 'default', block: false },
});

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, block, asChild = false, type, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button';
  return <Comp ref={ref} type={asChild ? undefined : (type ?? 'button')} className={cn(buttonVariants({ variant, size, block }), className)} {...props} />;
});
Button.displayName = 'Button';
