/** @jsxImportSource solid-js */
import { Tooltip as K } from '@kobalte/core/tooltip';
import type { JSX } from 'solid-js';
import { tooltipContent } from '@/components/ui/classes';

/**
 * Подсказка к кнопке-значку при наведении мышью или фокусе с клавиатуры (как components/ui/tooltip.tsx):
 * задержка 500 мс, отступ 6 px, сверху. На телефоне по касанию не всплывает — кнопка сразу срабатывает.
 * trigger — функция, которая получает свойства подсказки и рисует свою кнопку (как asChild у Radix).
 */
export function Tooltip(props: { label: JSX.Element; trigger: (p: Record<string, unknown>) => JSX.Element }) {
  return (
    <K openDelay={500} closeDelay={0} gutter={6} placement="top">
      <K.Trigger as={(p: Record<string, unknown>) => props.trigger(p)} />
      <K.Portal>
        <K.Content data-slot="tooltip-content" class={tooltipContent}>
          {props.label}
        </K.Content>
      </K.Portal>
    </K>
  );
}
