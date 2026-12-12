/** @jsxImportSource solid-js */
import { splitProps, type JSX } from 'solid-js';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { buttonCva } from '@/components/ui/classes';

export { buttonVariants } from '@/components/ui/classes';

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonCva>;

/** Кнопка shadcn на Solid (как components/ui/button.tsx); data-slot="button" — родитель подстраивает кнопки внутри себя */
export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['class', 'variant', 'size', 'block', 'type']);
  return <button data-slot="button" type={local.type ?? 'button'} class={cn(buttonCva({ variant: local.variant, size: local.size, block: local.block }), local.class)} {...rest} />;
}
