import { Tooltip as K } from '@kobalte/core/tooltip';
import { createSignal, mergeProps, type JSX } from 'solid-js';
import { tooltipContent } from '@/components/ui/classes';

/**
 * Подсказка к кнопке-значку при наведении мышью или фокусе с клавиатуры (как components/ui/tooltip.tsx):
 * задержка 500 мс, отступ 6 px, сверху. На телефоне по касанию не всплывает — кнопка сразу срабатывает.
 * trigger — функция, которая получает свойства подсказки и рисует свою кнопку (как asChild у Radix).
 * triggerProps — свойства кнопки снаружи (обработчики, ref, атрибуты меню): Kobalte сам вызывает и свои, и эти
 * обработчики и объединяет ref — так кнопка бывает сразу и с подсказкой, и кнопкой меню. data-state снаружи (меню)
 * главнее подсказки — как при вложенных asChild у Radix.
 */
export function Tooltip(props: { label: JSX.Element; trigger: (p: Record<string, unknown>) => JSX.Element; triggerProps?: Record<string, unknown>; placement?: 'top' | 'bottom' }) {
  // Состояние подсказки на кнопке — как data-state у Radix («closed» / «delayed-open»)
  const [open, setOpen] = createSignal(false);
  // Нажали кнопку — подсказка молчит, пока мышь не уйдёт с кнопки (как у Radix). Kobalte прячет её по клику,
  // но не отменяет уже запущенный таймер показа: без этого она всплывает над открытым меню или окном.
  // Мышь ушла и вернулась или фокус пришёл с клавиатуры (возврат фокуса после меню) — подсказка снова разрешена, как у Radix.
  const [hushed, setHushed] = createSignal(false);
  let pressing = false;
  const own = {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      setHushed(true);
      pressing = true;
      document.addEventListener('pointerup', () => (pressing = false), { once: true });
    },
    onClick: () => setHushed(true),
    onPointerEnter: () => setHushed(false),
    onPointerLeave: () => setHushed(false),
    onFocus: () => {
      if (!pressing) setHushed(false);
    },
    // Фокус ушёл (открылось окно) — подсказка закрывается, даже если мышь над кнопкой: иначе она остаётся
    // верхним слоем и перехватывает Esc у окна
    onBlur: () => setHushed(true),
  };
  return (
    <K openDelay={500} closeDelay={0} gutter={6} placement={props.placement ?? 'top'} open={hushed() ? false : undefined} onOpenChange={setOpen}>
      <K.Trigger {...props.triggerProps} {...chain(own, props.triggerProps)} as={(p: Record<string, unknown>) => props.trigger(mergeProps(p, { get 'data-state'() { return (props.triggerProps?.['data-state'] as string | undefined) ?? (open() && !hushed() ? 'delayed-open' : 'closed'); } }))} />
      <K.Portal>
        <K.Content data-slot="tooltip-content" class={tooltipContent}>
          {props.label}
        </K.Content>
      </K.Portal>
    </K>
  );
}

/** Свои обработчики подсказки плюс те, что пришли снаружи (меню, onClick кнопки): вызываются оба */
function chain(own: Record<string, (e: never) => void>, outer?: Record<string, unknown>) {
  const out: Record<string, (e: never) => void> = {};
  for (const [k, fn] of Object.entries(own)) {
    out[k] = (e: never) => {
      fn(e);
      const o = outer?.[k];
      if (typeof o === 'function') o(e);
    };
  }
  return out;
}
