import * as React from 'react';
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Группа переключателей shadcn (Radix ToggleGroup): стрелки, Home/End, роли radio.
 * Два вида: segmented — «Карта / Карточки» в общей рамке; chips — фильтры-«таблетки» («Сегодня · 7 дней · Период»).
 */
const groupVariants = cva('', {
  variants: {
    variant: {
      segmented: 'inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[12px] border border-border bg-card p-[3px] [scrollbar-width:none]',
      chips: 'flex flex-wrap gap-2 [&::-webkit-scrollbar]:hidden',
    },
  },
  defaultVariants: { variant: 'segmented' },
});

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
/** «Таблетка»: общий вид и для вкладок-«таблеток» (Tabs variant="chips"); выбранная — залита акцентом и светится */
export const chipItem = cn(
  'min-h-10 lg:min-h-[38px] rounded-full border border-border bg-card px-3.5 text-[14px] font-semibold whitespace-nowrap text-muted-foreground [transition:background_0.2s,color_0.2s,border-color_0.2s]',
  focusRing,
);

const itemVariants = cva('', {
  variants: {
    variant: {
      segmented: cn(
        'inline-flex min-h-10 lg:min-h-[38px] items-center justify-center gap-1.5 rounded-[9px] px-3 text-[14px] font-semibold whitespace-nowrap text-muted-foreground [transition:background_0.2s,color_0.2s,border-color_0.2s]',
        'hover:not-data-[state=on]:text-foreground disabled:opacity-40 data-[state=on]:bg-primary data-[state=on]:text-white data-[state=on]:shadow-[0_8px_24px_-12px_rgba(79,140,255,0.9)]',
        focusRing,
      ),
      chips: cn(chipItem, 'data-[state=off]:hover:text-foreground data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-white data-[state=on]:shadow-[0_8px_24px_-12px_rgba(79,140,255,0.9)]'),
    },
  },
  defaultVariants: { variant: 'segmented' },
});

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
