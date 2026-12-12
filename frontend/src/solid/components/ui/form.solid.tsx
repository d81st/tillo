/** @jsxImportSource solid-js */
import { createContext, createSignal, useContext, splitProps, type JSX } from 'solid-js';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import * as c from '@/components/ui/classes';

/**
 * Детали форм shadcn на Solid — та же разметка и те же классы (components/ui/classes.ts), что у версий на React:
 * метка, подпись поля, поле (обёртка), подсказка и ошибка, поле с подписью внутри рамки.
 */

export function Badge(props: JSX.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof c.badgeCva>) {
  const [local, rest] = splitProps(props, ['class', 'variant']);
  return <span data-slot="badge" class={cn(c.badgeCva({ variant: local.variant }), local.class)} {...rest} />;
}

/** Подпись поля: двойной клик не выделяет текст (как Radix Label) */
export function Label(props: JSX.LabelHTMLAttributes<HTMLLabelElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return (
    <label
      data-slot="label"
      class={cn(c.label, local.class)}
      onMouseDown={(e) => {
        if (!e.defaultPrevented && e.detail > 1) e.preventDefault();
      }}
      {...rest}
    />
  );
}

/**
 * Связь поля с подписью. React-версия узнаёт поле ввода среди детей (cloneElement); на Solid поле ввода само
 * «занимает» номер подписи (claimFieldId): тогда подпись указывает на него (for), а без поля ввода обёртка — группа
 * с aria-labelledby (переключатели, «таблетки»).
 */
interface FieldCtx {
  claim: () => string | undefined;
}
export const FieldContext = createContext<FieldCtx>();

/** Поле ввода внутри Field берёт номер подписи; вне Field или уже занято — undefined */
export function claimFieldId(): string | undefined {
  return useContext(FieldContext)?.claim();
}

export function createFieldLink(id: string) {
  const [claimed, setClaimed] = createSignal(false);
  let taken = false;
  const ctx: FieldCtx = {
    claim: () => {
      if (taken) return undefined;
      taken = true;
      setClaimed(true);
      return id;
    },
  };
  return { ctx, claimed };
}

export function FieldRoot(props: JSX.HTMLAttributes<HTMLDivElement> & { invalid?: boolean }) {
  const [local, rest] = splitProps(props, ['class', 'invalid']);
  return <div data-slot="field" data-invalid={local.invalid || undefined} class={cn(c.fieldRoot, local.invalid && c.fieldInvalid, local.class)} {...rest} />;
}

export function FieldDescription(props: JSX.HTMLAttributes<HTMLParagraphElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <p data-slot="field-description" class={cn(c.fieldDescription, local.class)} {...rest} />;
}

/** Текст ошибки под полем; читалка экрана объявляет его сразу */
export function FieldError(props: JSX.HTMLAttributes<HTMLParagraphElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <p role="alert" data-slot="field-error" class={cn(c.fieldError, local.class)} {...rest} />;
}

/** Рамка поля, а внутри — само поле и подписи («сум», «%») */
export function InputGroup(props: JSX.HTMLAttributes<HTMLDivElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <div role="group" data-slot="input-group" class={cn(c.inputGroup, local.class)} {...rest} />;
}

/** Поле внутри группы: без своей рамки и подсветки — их рисует группа; номер подписи берёт само */
export function InputGroupInput(props: JSX.InputHTMLAttributes<HTMLInputElement>) {
  const [local, rest] = splitProps(props, ['class', 'id']);
  const id = local.id ?? claimFieldId();
  return <input id={id} data-slot="input-group-control" class={cn(c.inputGroupInput, local.class)} {...rest} />;
}

export function InputGroupAddon(props: JSX.HTMLAttributes<HTMLSpanElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <span data-slot="input-group-addon" class={cn(c.inputGroupAddon, local.class)} {...rest} />;
}
