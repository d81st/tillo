import { Icon } from './icons';
import { SPHERES } from './industry';
import type { Industry } from './types';
import { radioText } from './ui';
import { RadioCard, RadioGroup } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';

/**
 * Выбор вида бизнеса: отрасли сгруппированы по сферам (развлечения, общепит, торговля, услуги, проживание).
 * Сфера — только заголовок группы; выбирают отрасль.
 */
export default function IndustryPicker({ value, onChange }: { value: Industry | ''; onChange: (v: Industry) => void }) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as Industry)}>
      {SPHERES.map((s) => (
        <div key={s.key} role="group" aria-label={s.label} className="flex flex-col gap-1.5">
          <div className="mt-1.5 flex items-baseline gap-2 first:mt-0">
            <span className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{s.label}</span>
            <span className="text-[12px] text-faint">{s.earns}</span>
          </div>
          {s.industries.map((i) => (
            <RadioCard key={i.value} value={i.value}>
              <Icon name={i.icon} size={20} />
              <span className={cn('min-w-0 flex-1', radioText)}>
                {i.label}
                <small>{i.desc}</small>
              </span>
            </RadioCard>
          ))}
        </div>
      ))}
    </RadioGroup>
  );
}
