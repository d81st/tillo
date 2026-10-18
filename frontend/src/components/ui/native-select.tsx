import * as React from 'react';
import { cn } from '@/lib/utils';
import { Icon } from '@/shared/icons';
import { inputBase } from './input';

/**
 * Native Select из shadcn: обычный <select>, только в нашем оформлении и со своей стрелкой.
 * На телефоне открывается системный список (барабан iOS, список Android) — как и раньше.
 * className — для самого <select>; обёртка во всю ширину.
 */
export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <div data-slot="native-select-wrapper" className="relative w-full has-[select:disabled]:opacity-50">
    <select ref={ref} data-slot="native-select" className={cn(inputBase, 'block cursor-pointer appearance-none pr-9 disabled:cursor-not-allowed', className)} {...props} />
    <Icon name="chevronDown" size={16} className="pointer-events-none absolute top-1/2 right-3 [transform:translateY(-50%)] text-muted-foreground" />
  </div>
));
NativeSelect.displayName = 'NativeSelect';
