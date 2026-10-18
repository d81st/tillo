import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '@/lib/utils';

/**
 * Карточка shadcn в нашем оформлении: тонкий блик сверху, при печати не рвётся между страницами.
 * asChild — оформить карточкой другой элемент (<section>, <form>, <aside>).
 * data-slot="card" — раскладки страниц подстраивают карточки через [&>[data-slot=card]]:…
 */
export const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & { asChild?: boolean }>(({ className, asChild, ...props }, ref) => {
  const Comp = asChild ? Slot : 'div';
  return (
    <Comp
      ref={ref}
      data-slot="card"
      className={cn(
        'rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] p-3.5 [transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:animate-none! motion-reduce:[transition:none]! print:break-inside-avoid print:border-[#ccc]',
        className,
      )}
      {...props}
    />
  );
});
Card.displayName = 'Card';

/** Заголовок карточки: значок, текст и значок-бейдж справа */
export const CardTitle = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="card-title"
    className={cn('mb-2 flex items-center gap-2 text-[15px] font-extrabold tracking-[0.005em] max-[601px]:text-[14.5px] [&_[data-slot=badge]]:ml-auto', className)}
    {...props}
  />
));
CardTitle.displayName = 'CardTitle';
