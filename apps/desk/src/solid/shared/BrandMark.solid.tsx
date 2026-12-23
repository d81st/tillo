import { Show } from 'solid-js';
import { initials } from '../../shared/format';

/** Знак бизнеса: его логотип, а пока логотипа нет — первые буквы названия на его цвете */
export default function BrandMark(props: { name: string; logo?: string | null; size?: number }) {
  const size = () => props.size ?? 36;
  const box = () => ({ width: `${size()}px`, height: `${size()}px` });
  return (
    <Show
      when={props.logo}
      fallback={
        <span
          class="grid shrink-0 place-items-center bg-primary font-heading font-extrabold text-white"
          style={{ ...box(), 'border-radius': `${Math.round(size() * 0.28)}px`, 'font-size': `${Math.round(size() * 0.39)}px` }}
        >
          {initials(props.name)}
        </span>
      }
    >
      {(src) => <img src={src()} alt="" class="shrink-0 object-contain" style={{ ...box(), 'border-radius': `${Math.round(size() * 0.18)}px` }} />}
    </Show>
  );
}
