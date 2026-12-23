import type { JSX } from 'solid-js';
import type { BrandView } from '../../../shared/brand.look';

const a = (pct: number) => `color-mix(in srgb, var(--accent) ${pct}%, transparent)`;

/** Рисунок фона — одним цветом бизнеса, без файлов: быстро и одинаково хорошо в тёмной и светлой теме */
const DRAWN: Record<Exclude<BrandView['backdrop'], 'photo'>, JSX.CSSProperties> = {
  plain: {},
  glow: { 'background-image': `radial-gradient(640px 440px at 50% 18%, ${a(24)}, transparent 72%)` },
  waves: {
    'background-image': `radial-gradient(120% 60% at 12% 108%, ${a(38)}, transparent 62%), radial-gradient(110% 55% at 92% 112%, ${a(26)}, transparent 60%), radial-gradient(90% 45% at 50% -12%, ${a(18)}, transparent 65%)`,
  },
  dots: { 'background-image': `radial-gradient(${a(34)} 1.6px, transparent 1.8px)`, 'background-size': '22px 22px' },
};

/** Фон страницы бизнеса; фото затемняется, чтобы карточка входа читалась на любом снимке */
export default function BrandBackdrop(props: { brand: Pick<BrandView, 'backdrop' | 'photo'>; class?: string; children: JSX.Element }) {
  const style = (): JSX.CSSProperties => {
    const { backdrop, photo } = props.brand;
    if (backdrop !== 'photo') return DRAWN[backdrop];
    // Снимок ещё не загружен — обычное свечение
    return photo ? { 'background-image': `linear-gradient(rgba(6,9,14,.45), rgba(6,9,14,.6)), url("${photo}")`, 'background-size': 'cover', 'background-position': 'center' } : DRAWN.glow;
  };
  return (
    <div class={props.class} style={style()}>
      {props.children}
    </div>
  );
}
