import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';
import { chipItem } from './toggle-group';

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
        variant === 'bar' ? 'grid auto-cols-[minmax(max-content,1fr)] grid-flow-col gap-1 overflow-x-auto overscroll-x-contain rounded-[14px] border border-border bg-card p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex flex-wrap gap-2 [&::-webkit-scrollbar]:hidden',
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
          variant === 'bar'
            ? 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[11px] px-3 text-[14px] whitespace-nowrap font-bold text-muted-foreground [transition:background_0.2s,color_0.2s] data-[state=active]:bg-surface-3 data-[state=active]:text-foreground data-[state=active]:shadow-[inset_0_0_0_1px_var(--border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
            : cn(chipItem, 'data-[state=inactive]:hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-white data-[state=active]:shadow-[0_8px_24px_-12px_rgba(79,140,255,0.9)]'),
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
