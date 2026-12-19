import * as React from 'react';
import { cn } from '@/lib/utils';
import { Icon } from '@/shared/icons';
import { inputBase } from './input';
import { nativeSelect, nativeSelectIcon, nativeSelectWrapper } from './classes';

/**
 * Native Select из shadcn: обычный <select>, только в нашем оформлении и со своей стрелкой.
 * На телефоне открывается системный список (барабан iOS, список Android) — как и раньше.
 * className — для самого <select>; обёртка во всю ширину.
 */
export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <div data-slot="native-select-wrapper" className={nativeSelectWrapper}>
    <select ref={ref} data-slot="native-select" className={cn(inputBase, nativeSelect, className)} {...props} />
    <Icon name="chevronDown" size={16} className={nativeSelectIcon} />
  </div>
));
NativeSelect.displayName = 'NativeSelect';
