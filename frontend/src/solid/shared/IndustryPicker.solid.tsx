/** @jsxImportSource solid-js */
import { For } from 'solid-js';
import { cn } from '@/lib/utils';
import { SPHERES } from '../../shared/industry';
import type { Industry } from '../../shared/types';
import { radioText } from '../../shared/ui/styles';
import { RadioCard, RadioGroup } from '../components/ui/radio-group.solid';
import { Icon } from './icons.solid';

/** Выбор вида бизнеса (как shared/IndustryPicker.tsx): отрасли по сферам; сфера — только заголовок группы */
export default function IndustryPicker(props: { value: Industry | ''; onChange: (v: Industry) => void }) {
  return (
    <RadioGroup value={props.value} onValueChange={(v) => props.onChange(v as Industry)}>
      <For each={SPHERES}>
        {(s) => (
          <div role="group" aria-label={s.label} class="flex flex-col gap-1.5">
            <div class="mt-1.5 flex items-baseline gap-2 first:mt-0">
              <span class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{s.label}</span>
              <span class="text-[12px] text-faint">{s.earns}</span>
            </div>
            <For each={s.industries}>
              {(i) => (
                <RadioCard value={i.value}>
                  <Icon name={i.icon} size={20} />
                  <span class={cn('min-w-0 flex-1', radioText)}>
                    {i.label}
                    <small>{i.desc}</small>
                  </span>
                </RadioCard>
              )}
            </For>
          </div>
        )}
      </For>
    </RadioGroup>
  );
}
