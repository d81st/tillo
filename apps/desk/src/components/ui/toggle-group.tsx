import * as React from 'react';
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { toggleGroupVariants as groupVariants, toggleItemVariants as itemVariants } from './classes';

export { chipItem } from './classes';

/**
 * Группа переключателей shadcn (Radix ToggleGroup): стрелки, Home/End, роли radio.
 * Два вида: segmented — «Карта / Карточки» в общей рамке; chips — фильтры-«таблетки» («Сегодня · 7 дней · Период»).
 */
type Variant = VariantProps<typeof groupVariants>['variant'];
const VariantContext = React.createContext<Variant>('segmented');

export const ToggleGroup = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root> & { variant?: Variant }
>(({ className, variant = 'segmented', ...props }, ref) => (
  <VariantContext.Provider value={variant}>
    <ToggleGroupPrimitive.Root ref={ref} data-slot="toggle-group" data-variant={variant} className={cn(groupVariants({ variant }), className)} {...props} />
  </VariantContext.Provider>
));
ToggleGroup.displayName = ToggleGroupPrimitive.Root.displayName;

export const ToggleGroupItem = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item>
>(({ className, ...props }, ref) => {
  const variant = React.useContext(VariantContext);
  return <ToggleGroupPrimitive.Item ref={ref} data-slot="toggle-group-item" className={cn(itemVariants({ variant }), className)} {...props} />;
});
ToggleGroupItem.displayName = ToggleGroupPrimitive.Item.displayName;
