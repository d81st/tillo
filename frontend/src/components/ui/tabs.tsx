import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';
import { tabsListBar, tabsListChips, tabsTriggerBar, tabsTriggerChips } from './classes';

/**
 * Вкладки shadcn (Radix Tabs): роли tablist/tab/tabpanel, стрелки переключают вкладки.
 * bar — плашка с равными вкладками (Пульт на телефоне): надпись всегда в одну строку — если все не помещаются,
 * каждая вкладка берёт свою ширину и плашка прокручивается вбок; chips — вкладки-«таблетки» (Настройки).
 */
type Variant = 'bar' | 'chips';
const VariantContext = React.createContext<Variant>('bar');

export const Tabs = TabsPrimitive.Root;

export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & { variant?: Variant }
>(({ className, variant = 'bar', ...props }, ref) => (
  <VariantContext.Provider value={variant}>
    <TabsPrimitive.List
      ref={ref}
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(
        variant === 'bar' ? tabsListBar : tabsListChips,
        className,
      )}
      {...props}
    />
  </VariantContext.Provider>
));
TabsList.displayName = TabsPrimitive.List.displayName;

export const TabsTrigger = React.forwardRef<React.ElementRef<typeof TabsPrimitive.Trigger>, React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>>(
  ({ className, ...props }, ref) => {
    const variant = React.useContext(VariantContext);
    return (
      <TabsPrimitive.Trigger
        ref={ref}
        data-slot="tabs-trigger"
        className={cn(
          variant === 'bar' ? tabsTriggerBar : tabsTriggerChips,
          className,
        )}
        {...props}
      />
    );
  },
);
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

export const TabsContent = React.forwardRef<React.ElementRef<typeof TabsPrimitive.Content>, React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>>(
  ({ className, ...props }, ref) => <TabsPrimitive.Content ref={ref} data-slot="tabs-content" className={cn('outline-none', className)} {...props} />,
);
TabsContent.displayName = TabsPrimitive.Content.displayName;
