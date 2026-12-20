/** @jsxImportSource solid-js */
import { children as resolveChildren, createRenderEffect, splitProps, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import * as c from '@/components/ui/classes';
import { claimFieldId } from './form.solid';
import { Icon } from '../../shared/icons.solid';

/**
 * Простые детали shadcn на Solid — та же разметка и те же классы (components/ui/classes.ts), что у версий на React:
 * пустой список, плашка, заглушка загрузки, карточка, таблица, поле ввода.
 */
type Div = JSX.HTMLAttributes<HTMLDivElement>;

/** as — другой тег вместо div (как asChild у React: <Card asChild><section>…) */
const slot = (name: string, base: string) => (props: Div & { as?: 'section' | 'div' | 'aside' | 'form'; onSubmit?: (e: SubmitEvent) => void }) => {
  const [local, rest] = splitProps(props, ['class', 'as']);
  return <Dynamic component={local.as ?? 'div'} data-slot={name} class={cn(base, local.class)} {...rest} />;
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

/** Переключатель (как components/ui/switch.tsx на Radix): кнопка role=switch, состояние в aria-checked и data-state */
export function Switch(props: { checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; class?: string; id?: string; 'aria-label'?: string }) {
  const state = () => (props.checked ? 'checked' : 'unchecked');
  return (
    <button
      type="button"
      role="switch"
      id={props.id}
      aria-label={props['aria-label']}
      aria-checked={props.checked}
      data-state={state()}
      data-disabled={props.disabled ? '' : undefined}
      disabled={props.disabled}
      value="on"
      class={cn(c.switchRoot, props.class)}
      onClick={() => props.onCheckedChange(!props.checked)}
    >
      <span data-state={state()} data-disabled={props.disabled ? '' : undefined} class={c.switchThumb} />
    </button>
  );
}

/** Обычный <select> в нашем оформлении (как components/ui/native-select.tsx); внутри Field берёт номер подписи */
export function NativeSelect(props: JSX.SelectHTMLAttributes<HTMLSelectElement>) {
  const [local, rest] = splitProps(props, ['class', 'id', 'children', 'value']);
  const id = local.id ?? claimFieldId();
  let el!: HTMLSelectElement;
  const options = resolveChildren(() => local.children);
  const view = (
    <div data-slot="native-select-wrapper" class={c.nativeSelectWrapper}>
      <select ref={el} id={id} data-slot="native-select" class={cn(c.inputBase, c.nativeSelect, local.class)} {...rest}>
        {options()}
      </select>
      <Icon name="chevronDown" size={16} class={c.nativeSelectIcon} />
    </div>
  );
  // Значение — после вариантов и заново при каждой их смене (варианты пришли с сервера позже): иначе браузер
  // не находит такого варианта и показывает первый. Как управляемый <select> у React
  createRenderEffect(() => {
    options();
    const v = local.value;
    // Без value — выбор задают сами варианты (selected)
    if (v === undefined) return;
    const want = v === null ? '' : String(v);
    if (el.value !== want) el.value = want;
  });
  return view;
}

/** Кружок с буквами имени (как components/ui/avatar.tsx) */
export function Avatar(props: JSX.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof c.avatarVariants>) {
  const [local, rest] = splitProps(props, ['class', 'tone', 'size']);
  return <span data-slot="avatar" class={cn(c.avatarVariants({ tone: local.tone, size: local.size }), local.class)} {...rest} />;
}

export function AvatarFallback(props: JSX.HTMLAttributes<HTMLSpanElement>) {
  const [local, rest] = splitProps(props, ['class']);
  return <span data-slot="avatar-fallback" class={cn(c.avatarFallback, local.class)} {...rest} />;
}

/** Многострочное поле (как components/ui/textarea.tsx); внутри Field берёт номер подписи */
export function Textarea(props: JSX.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const [local, rest] = splitProps(props, ['class', 'id']);
  const id = local.id ?? claimFieldId();
  return <textarea id={id} data-slot="textarea" class={cn(c.inputBase, c.textarea, local.class)} {...rest} />;
}

/** Полоса заполнения 0–100 (как components/ui/progress.tsx): роль progressbar; indicatorClass — цвет полосы */
export function Progress(props: { value: number; class?: string; indicatorClass?: string }) {
  const v = () => Math.max(0, Math.min(100, props.value));
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v())} data-slot="progress" class={cn('h-1.5 overflow-hidden rounded-full bg-surface-3', props.class)}>
      <div data-slot="progress-indicator" class={cn('h-full rounded-full bg-money-in', props.indicatorClass)} style={{ width: `${v()}%` }} />
    </div>
  );
}
