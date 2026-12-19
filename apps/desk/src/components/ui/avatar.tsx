import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { avatarFallback, avatarVariants } from './classes';

/**
 * Avatar из shadcn: кружок с буквами имени (фото у нас нет — всегда AvatarFallback).
 * soft — мягкий синий (списки клиентов и сотрудников), solid — залитый (аккаунт, шапка).
 * asChild — кружок-кнопка (меню аккаунта в шапке).
 */
export const Avatar = React.forwardRef<HTMLSpanElement, React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof avatarVariants> & { asChild?: boolean }>(
  ({ className, tone, size, asChild, ...props }, ref) => {
    const Comp = asChild ? Slot : 'span';
    return <Comp ref={ref} data-slot="avatar" className={cn(avatarVariants({ tone, size }), className)} {...props} />;
  },
);
Avatar.displayName = 'Avatar';

/** Буквы имени внутри кружка */
export function AvatarFallback({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span data-slot="avatar-fallback" className={cn(avatarFallback, className)} {...props} />;
}
