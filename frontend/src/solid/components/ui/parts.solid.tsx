/** @jsxImportSource solid-js */
import { splitProps, type JSX } from 'solid-js';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import * as c from '@/components/ui/classes';
import { claimFieldId } from './form.solid';

/**
 * Простые детали shadcn на Solid — та же разметка и те же классы (components/ui/classes.ts), что у версий на React:
 * пустой список, плашка, заглушка загрузки, карточка, таблица, поле ввода.
 */
type Div = JSX.HTMLAttributes<HTMLDivElement>;

const slot = (name: string, base: string) => (props: Div) => {
  const [local, rest] = splitProps(props, ['class']);
  return <div data-slot={name} class={cn(base, local.class)} {...rest} />;
};

export const Empty = slot('empty', c.empty);
export const EmptyMedia = slot('empty-media', c.emptyMedia);
export const EmptyTitle = slot('empty-title', c.emptyTitle);
export const EmptyDescription = slot('empty-description', c.emptyDescription);
export const EmptyContent = slot('empty-content', c.emptyContent);
export const SkeletonBar = slot('skeleton', c.skeletonBar);
export const Card = slot('card', c.card);
export const CardTitle = slot('card-title', c.cardTitle);

export function Alert(props: Div & VariantProps<typeof c.alertVariants>) {
  const [local, rest] = splitProps(props, ['class', 'variant']);
  return <div role="alert" data-slot="alert" data-variant={local.variant ?? 'info'} class={cn(c.alertVariants({ variant: local.variant }), local.class)} {...rest} />;
}

/** Поле ввода; внутри Field само берёт номер подписи (тап по подписи ставит курсор в поле) */
export function Input(props: JSX.InputHTMLAttributes<HTMLInputElement>) {
  const [local, rest] = splitProps(props, ['class', 'id']);
  const id = local.id ?? claimFieldId();
  return <input id={id} data-slot="input" class={cn(c.inputBase, local.class)} {...rest} />;
}

export function Table(props: JSX.HTMLAttributes<HTMLTableElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return (
    <div class={c.tableWrap}>
      <table class={cn(c.table, local.class)} {...rest} />
    </div>
  );
}

export function TableHead(props: JSX.ThHTMLAttributes<HTMLTableCellElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <th class={cn(c.tableHead, local.class)} {...rest} />;
}

export function TableCell(props: JSX.TdHTMLAttributes<HTMLTableCellElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <td class={cn(c.tableCell, local.class)} {...rest} />;
}

export function TableCaption(props: JSX.HTMLAttributes<HTMLTableCaptionElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <caption class={cn(c.tableCaption, local.class)} {...rest} />;
}
