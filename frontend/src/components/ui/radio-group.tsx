import * as React from 'react';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import { cn } from '@/lib/utils';

/**
 * RadioGroup из shadcn (Radix): выбор одного варианта, стрелки переключают, роли radio.
 * У нас вариант — целая карточка с кружком слева (RadioCard): «В общую кассу», пакет, точка для переноса.
 */
export const RadioGroup = React.forwardRef<React.ElementRef<typeof RadioGroupPrimitive.Root>, React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>>(
  ({ className, ...props }, ref) => <RadioGroupPrimitive.Root ref={ref} data-slot="radio-group" className={cn('flex flex-col gap-2', className)} {...props} />,
);
RadioGroup.displayName = RadioGroupPrimitive.Root.displayName;

/** Вид карточки выбора; active — выбранная (синяя рамка и подложка) */
export const radioCardClass = (active?: boolean) =>
  cn('flex min-h-[52px] w-full items-center gap-3 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left', active && 'border-primary bg-[var(--accent-soft)]');

export const RadioCard = React.forwardRef<React.ElementRef<typeof RadioGroupPrimitive.Item>, React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>>(
  ({ className, children, ...props }, ref) => (
    <RadioGroupPrimitive.Item
      ref={ref}
      data-slot="radio-card"
      className={cn(
        'group/radio',
        radioCardClass(),
        'data-[state=checked]:border-primary data-[state=checked]:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        className,
      )}
      {...props}
    >
      <span
        data-slot="radio-dot"
        className="size-5 shrink-0 rounded-full border-2 border-border-strong group-data-[state=checked]/radio:border-primary group-data-[state=checked]/radio:shadow-[inset_0_0_0_4px_var(--surface),inset_0_0_0_10px_var(--accent)]"
      />
      {children}
    </RadioGroupPrimitive.Item>
  ),
);
RadioCard.displayName = 'RadioCard';
