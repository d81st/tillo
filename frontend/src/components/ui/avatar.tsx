import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Avatar из shadcn: кружок с буквами имени (фото у нас нет — всегда AvatarFallback).
 * soft — мягкий синий (списки клиентов и сотрудников), solid — залитый (аккаунт, шапка).
 * asChild — кружок-кнопка (меню аккаунта в шапке).
 */
const avatarVariants = cva('grid shrink-0 place-items-center rounded-full font-bold', {
  variants: {
    tone: {
      soft: 'bg-[linear-gradient(135deg,rgba(79,140,255,0.22),rgba(79,140,255,0.08))] text-primary',
      solid: 'bg-primary text-white',
    },
    size: {
      sm: 'size-10 p-0 lg:size-[38px] text-[14px] leading-none',
      md: 'size-11 group-data-[variant=debtor]/item:size-[38px] group-data-[variant=debtor]/item:text-[15px]',
      lg: 'size-[52px] text-[18px]',
    },
  },
  defaultVariants: { tone: 'soft', size: 'md' },
});

export const Avatar = React.forwardRef<HTMLSpanElement, React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof avatarVariants> & { asChild?: boolean }>(
  ({ className, tone, size, asChild, ...props }, ref) => {
    const Comp = asChild ? Slot : 'span';
    return <Comp ref={ref} data-slot="avatar" className={cn(avatarVariants({ tone, size }), className)} {...props} />;
  },
);
Avatar.displayName = 'Avatar';

/** Буквы имени внутри кружка */
export function AvatarFallback({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span data-slot="avatar-fallback" className={cn('leading-[inherit]', className)} {...props} />;
}
