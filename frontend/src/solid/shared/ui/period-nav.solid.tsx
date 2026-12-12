/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { periodNav, periodNavReset, periodNavText } from '../../../shared/ui/classes';
import { IconButton } from './button.solid';

/**
 * «‹ период ›» (как shared/ui/period-nav.tsx): день или месяц стрелками. onReset — вернуться к текущему периоду:
 * тогда надпись нажимается, если показан не текущий период.
 */
export function PeriodNav(props: { label: JSX.Element; onPrev: () => void; onNext: () => void; unit?: 'day' | 'month'; nextDisabled?: boolean; onReset?: () => void; isCurrent?: boolean; class?: string }) {
  const words = () => ((props.unit ?? 'day') === 'day' ? ['Предыдущий день', 'Следующий день', 'К сегодняшнему дню'] : ['Прошлый месяц', 'Следующий месяц', 'К текущему месяцу']);
  return (
    <div class={cn(periodNav, props.class)} data-slot="period-nav">
      <IconButton icon="chevronLeft" label={words()[0]} onClick={() => props.onPrev()} />
      <Show
        when={props.onReset && !props.isCurrent}
        fallback={
          <span class={periodNavText} aria-live="polite">
            {props.label}
          </span>
        }
      >
        <button type="button" class={cn(periodNavText, periodNavReset)} onClick={() => props.onReset!()} title={words()[2]}>
          {props.label}
        </button>
      </Show>
      <IconButton icon="chevronRight" label={words()[1]} onClick={() => props.onNext()} disabled={props.nextDisabled} />
    </div>
  );
}
