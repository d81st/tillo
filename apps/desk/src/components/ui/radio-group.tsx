import * as React from 'react';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import { cn } from '@/lib/utils';
import { radioCard, radioCardActive, radioCardItem, radioDot, radioGroup } from './classes';

/**
 * RadioGroup из shadcn (Radix): выбор одного варианта, стрелки переключают, роли radio.
 * У нас вариант — целая карточка с кружком слева (RadioCard): «В общую кассу», пакет, точка для переноса.
 */
export const RadioGroup = React.forwardRef<React.ElementRef<typeof RadioGroupPrimitive.Root>, React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>>(
  ({ className, ...props }, ref) => <RadioGroupPrimitive.Root ref={ref} data-slot="radio-group" className={cn(radioGroup, className)} {...props} />,
);
RadioGroup.displayName = RadioGroupPrimitive.Root.displayName;

/** Вид карточки выбора; active — выбранная (синяя рамка и подложка) */
export const radioCardClass = (active?: boolean) => cn(radioCard, active && radioCardActive);

export const RadioCard = React.forwardRef<React.ElementRef<typeof RadioGroupPrimitive.Item>, React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>>(
  ({ className, children, ...props }, ref) => (
    <RadioGroupPrimitive.Item
      ref={ref}
      data-slot="radio-card"
      className={cn(
        'group/radio',
        radioCardClass(),
        radioCardItem,
        className,
      )}
      {...props}
    >
      <span data-slot="radio-dot" className={radioDot} />
      {children}
    </RadioGroupPrimitive.Item>
  ),
);
RadioCard.displayName = 'RadioCard';
