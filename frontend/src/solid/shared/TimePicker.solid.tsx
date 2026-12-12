/** @jsxImportSource solid-js */
import { createSignal, For } from 'solid-js';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover.solid';
import { timePickerCell, timePickerContent, timePickerGrid, timePickerHead, timePickerTrigger } from '../../shared/ui/classes';
import { Icon } from './icons.solid';

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

/**
 * Выбор времени (как shared/TimePicker.tsx): всегда 24 часа — «22:30», какой бы язык ни стоял на телефоне.
 * Сначала час, потом минуты (шаг 5 мин) — окно закрывается само. Значение — строка «ЧЧ:ММ».
 */
export default function TimePicker(props: { value: string; onChange: (v: string) => void; disabled?: boolean; ariaLabel?: string; placeholder?: string }) {
  const [open, setOpen] = createSignal(false);
  const hh = () => (props.value ? props.value.slice(0, 5).split(':')[0] : '');
  const mm = () => (props.value ? props.value.slice(0, 5).split(':')[1] : '');
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        data-slot="time-picker"
        data-state={open() ? 'open' : 'closed'}
        disabled={props.disabled}
        class={cn(...timePickerTrigger, !props.value && 'text-faint')}
        aria-label={props.ariaLabel ? `${props.ariaLabel}: ${props.value || 'не выбрано'}` : undefined}
      >
        <span class="min-w-0 flex-1 font-mono tabular-nums">{props.value ? `${hh()}:${mm()}` : (props.placeholder ?? '—:—')}</span>
        <Icon name="clock" size={20} />
      </PopoverTrigger>
      <PopoverContent class={timePickerContent}>
        <div class={timePickerHead}>Часы</div>
        <div class={timePickerGrid} role="group" aria-label="Часы">
          <For each={HOURS}>
            {(h) => (
              <button type="button" class={timePickerCell} aria-pressed={h === hh()} onClick={() => props.onChange(`${h}:${mm() || '00'}`)}>
                {h}
              </button>
            )}
          </For>
        </div>
        <div class={cn('mt-2.5', timePickerHead)}>Минуты</div>
        <div class={timePickerGrid} role="group" aria-label="Минуты">
          <For each={MINUTES}>
            {(m) => (
              <button
                type="button"
                class={timePickerCell}
                aria-pressed={m === mm()}
                onClick={() => {
                  props.onChange(`${hh() || '00'}:${m}`);
                  setOpen(false);
                }}
              >
                :{m}
              </button>
            )}
          </For>
        </div>
      </PopoverContent>
    </Popover>
  );
}
