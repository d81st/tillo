import * as React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '@/lib/utils';
import { switchRoot, switchThumb } from './classes';

/** Переключатель shadcn (Radix Switch): клавиатура, роль switch и состояние для экранных дикторов */
export const Switch = React.forwardRef<React.ElementRef<typeof SwitchPrimitive.Root>, React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>>(
  ({ className, ...props }, ref) => (
    <SwitchPrimitive.Root
      ref={ref}
      className={cn(switchRoot, className)}
      {...props}
    >
      <SwitchPrimitive.Thumb className={switchThumb} />
    </SwitchPrimitive.Root>
  ),
);
Switch.displayName = SwitchPrimitive.Root.displayName;
