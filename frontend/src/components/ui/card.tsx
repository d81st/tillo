import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '@/lib/utils';
import { card, cardTitle } from './classes';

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
      className={cn(card, className)}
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
    className={cn(cardTitle, className)}
    {...props}
  />
));
CardTitle.displayName = 'CardTitle';
