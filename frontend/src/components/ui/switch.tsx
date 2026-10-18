import * as React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '@/lib/utils';

/** Переключатель shadcn (Radix Switch): клавиатура, роль switch и состояние для экранных дикторов */
export const Switch = React.forwardRef<React.ElementRef<typeof SwitchPrimitive.Root>, React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>>(
  ({ className, ...props }, ref) => (
    <SwitchPrimitive.Root
      ref={ref}
      className={cn(
        'relative h-7 w-[46px] shrink-0 cursor-pointer rounded-full border border-border bg-surface-3 p-0 [transition:background_0.15s] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed data-[state=checked]:border-primary data-[state=checked]:bg-primary',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="absolute top-[3px] left-[3px] block size-5 rounded-full bg-muted-foreground [transition:transform_0.15s,background_0.15s] data-[state=checked]:bg-white data-[state=checked]:[transform:translateX(18px)]" />
    </SwitchPrimitive.Root>
  ),
);
Switch.displayName = SwitchPrimitive.Root.displayName;
