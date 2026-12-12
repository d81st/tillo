/** @jsxImportSource solid-js */
import { cn } from '@/lib/utils';
import { ICON_PATHS, type IconName } from '../../shared/icon-paths';

export type { IconName } from '../../shared/icon-paths';

/** Значок из общего набора (shared/icon-paths.ts) — та же разметка, что у Icon на React. Размеры: 16 / 20 / 24 */
export function Icon(props: { name: IconName; size?: 16 | 20 | 24 | 28 | 32 | 40; class?: string; title?: string }) {
  const size = () => props.size ?? 20;
  return (
    <svg
      class={cn('icon block shrink-0', props.class)}
      width={size()}
      height={size()}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={props.name === 'more' ? 3 : 2}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden={props.title ? undefined : true}
      role={props.title ? 'img' : undefined}
    >
      {props.title && <title>{props.title}</title>}
      <path d={ICON_PATHS[props.name] ?? ICON_PATHS.box} />
    </svg>
  );
}
