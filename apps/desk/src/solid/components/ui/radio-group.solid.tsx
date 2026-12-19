/** @jsxImportSource solid-js */
import { createContext, createSignal, useContext, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { radioCard, radioCardItem, radioDot, radioGroup } from '@/components/ui/classes';

const Ctx = createContext<{ value: () => string; select: (v: string) => void }>();

/**
 * Выбор одного варианта карточками (как components/ui/radio-group.tsx на Radix): роли radiogroup/radio,
 * стрелки переносят фокус и сразу выбирают (по кругу), Tab попадает на выбранную карточку (или первую).
 */
export function RadioGroup(props: { value: string; onValueChange: (v: string) => void; class?: string; children: JSX.Element }) {
  let root!: HTMLDivElement;
  // Фокус внутри группы — сама группа из обхода Tab выходит (как у Radix: tabindex -1)
  const [inside, setInside] = createSignal(false);
  const items = () => [...root.querySelectorAll<HTMLButtonElement>('[role=radio]:not([disabled])')];
  const move = (from: HTMLElement, dir: 1 | -1) => {
    const list = items();
    if (!list.length) return;
    const i = list.indexOf(from as HTMLButtonElement);
    const next = list[(i + dir + list.length) % list.length];
    next.focus();
    next.click();
  };
  return (
    <Ctx.Provider value={{ value: () => props.value, select: (v) => props.onValueChange(v) }}>
      <div
        ref={root}
        role="radiogroup"
        aria-required="false"
        dir="ltr"
        tabindex={inside() ? -1 : 0}
        style={{ outline: 'none' }}
        data-slot="radio-group"
        class={cn(radioGroup, props.class)}
        onFocusIn={() => setInside(true)}
        onFocusOut={(e) => setInside(root.contains(e.relatedTarget as Node))}
        onFocus={(e) => {
          if (e.target !== root) return;
          const list = items();
          (list.find((b) => b.getAttribute('aria-checked') === 'true') ?? list[0])?.focus();
        }}
        onKeyDown={(e) => {
          const t = e.target as HTMLElement;
          if (t.getAttribute('role') !== 'radio') return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
            e.preventDefault();
            move(t, 1);
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
            e.preventDefault();
            move(t, -1);
          }
        }}
      >
        {props.children}
      </div>
    </Ctx.Provider>
  );
}

/** Карточка-вариант с кружком слева */
export function RadioCard(props: { value: string; disabled?: boolean; class?: string; children: JSX.Element }) {
  const ctx = useContext(Ctx)!;
  const on = () => ctx.value() === props.value;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on()}
      data-state={on() ? 'checked' : 'unchecked'}
      value={props.value}
      tabindex="-1"
      disabled={props.disabled}
      data-slot="radio-card"
      class={cn('group/radio', radioCard, radioCardItem, props.class)}
      onClick={() => ctx.select(props.value)}
    >
      <span data-slot="radio-dot" class={radioDot} />
      {props.children}
    </button>
  );
}
