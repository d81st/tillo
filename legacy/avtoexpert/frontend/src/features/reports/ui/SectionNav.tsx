import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SECTIONS } from '../lib/sections';

interface SectionNavProps {
  currentStep: number;
  /** Незаполненные обязательные поля по шагам; `null` — заключение ещё не создано. */
  missingByStep: Record<number, string[]> | null;
  photosCount: number;
  /** Разделы, ушедшие с ошибками и не сохранённые на сервере. */
  unsavedSteps?: readonly number[];
  onSelect: (step: number) => void;
}

/** Состояние раздела для подписи под названием. */
function sectionState(
  step: number,
  missingByStep: Record<number, string[]> | null,
  photosCount: number,
): { done: boolean; text: string } {
  if (step === 5) {
    return photosCount > 0
      ? { done: true, text: `${photosCount} фото` }
      : { done: false, text: 'нет фото' };
  }
  if (!missingByStep) return { done: false, text: step === 1 ? 'заполните' : '—' };
  const left = missingByStep[step]?.length ?? 0;
  return left === 0 ? { done: true, text: 'готово' } : { done: false, text: `осталось ${left}` };
}

/**
 * Оглавление заключения: пять разделов с отметкой «готово / осталось N».
 * Нажатие открывает раздел; заполненный текущий раздел при этом сохраняется.
 */
export function SectionNav({
  currentStep,
  missingByStep,
  photosCount,
  unsavedSteps = [],
  onSelect,
}: SectionNavProps) {
  return (
    <nav aria-label="Разделы заключения" className="grid grid-cols-5 gap-1.5 sm:gap-2">
      {SECTIONS.map((section) => {
        const active = section.step === currentStep;
        const unsaved = unsavedSteps.includes(section.step);
        const state = sectionState(section.step, missingByStep, photosCount);
        const done = state.done && !unsaved;
        const text = unsaved ? 'не сохранено' : state.text;
        return (
          <button
            key={section.step}
            type="button"
            aria-current={active ? 'step' : undefined}
            onClick={() => onSelect(section.step)}
            className={cn(
              'flex min-w-0 flex-col items-center gap-1 rounded-xl border p-1.5 text-center transition-colors sm:p-2.5',
              active
                ? 'border-primary bg-primary/5 ring-1 ring-primary'
                : 'border-transparent hover:bg-muted/60',
            )}
          >
            <span
              className={cn(
                'flex size-8 items-center justify-center rounded-full text-sm font-bold sm:size-9',
                done
                  ? 'bg-success/15 text-success'
                  : active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground',
              )}
            >
              {done ? <Check className="size-4" /> : section.step}
            </span>
            <span className="w-full truncate text-[11px] font-medium leading-tight text-foreground sm:whitespace-normal sm:text-sm">
              <span className="sm:hidden">{section.short}</span>
              <span className="hidden sm:inline">{section.title}</span>
            </span>
            <span
              className={cn(
                'w-full truncate text-[10px] sm:text-xs',
                done
                  ? 'text-success'
                  : unsaved || text.startsWith('осталось')
                    ? 'text-amber-700'
                    : 'text-muted-foreground',
              )}
            >
              <span className="sm:hidden">{text.replace('осталось', 'ещё')}</span>
              <span className="hidden sm:inline">{text}</span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
