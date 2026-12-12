/** @jsxImportSource solid-js */
import { For, Show, type JSX } from 'solid-js';
import { Alert, Card, Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle, SkeletonBar } from '../../components/ui/parts.solid';
import { errorState, errorText, skeletonCard, skeletonStack, skeletonWidth } from '../../../shared/ui/classes';
import { Icon, type IconName } from '../icons.solid';
import { Button } from './button.solid';

/** Заглушка, пока данные грузятся (как shared/ui/states.tsx): полосы разной длины; card — внутри карточки */
export function Skeleton(props: { lines?: number; card?: boolean }) {
  const bars = () => <For each={Array.from({ length: props.lines ?? 3 }, (_, i) => i)}>{(i) => <SkeletonBar style={{ width: skeletonWidth(i) }} />}</For>;
  return (
    <Show
      when={props.card}
      fallback={
        <div data-loading="" class={skeletonStack} aria-busy="true" aria-label="Загрузка">
          {bars()}
        </div>
      }
    >
      <Card data-loading="" class={skeletonCard} aria-busy="true" aria-label="Загрузка">
        {bars()}
      </Card>
    </Show>
  );
}

export function SkeletonGrid(props: { count?: number; class?: string }) {
  return (
    <div class={props.class ?? 'grid grid-cols-2 gap-2.5'}>
      <For each={Array.from({ length: props.count ?? 4 })}>{() => <Skeleton card lines={3} />}</For>
    </div>
  );
}

export function EmptyState(props: { icon?: IconName; title: string; text?: JSX.Element; action?: JSX.Element }) {
  return (
    <Empty>
      <EmptyMedia>
        <Icon name={props.icon ?? 'inbox'} size={32} />
      </EmptyMedia>
      <EmptyTitle>{props.title}</EmptyTitle>
      <Show when={props.text}>
        <EmptyDescription>{props.text}</EmptyDescription>
      </Show>
      <Show when={props.action}>
        <EmptyContent>{props.action}</EmptyContent>
      </Show>
    </Empty>
  );
}

/** Ошибка загрузки — красная плашка с кнопкой «Повторить» */
export function ErrorState(props: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="danger" class={errorState}>
      <Icon name="alert" size={24} />
      <div class={errorText}>{props.message}</div>
      <Show when={props.onRetry}>
        <Button tone="secondary" size="sm" icon="refresh" onClick={() => props.onRetry?.()}>
          Повторить
        </Button>
      </Show>
    </Alert>
  );
}
