import { cn } from '@/lib/utils';
import { ICON_PATHS as PATHS, type IconName } from './icon-paths';

export type { IconName } from './icon-paths';

/** Единый набор инлайновых SVG-иконок (контур 2px, 24×24; пути — icon-paths.ts, общие с экранами на Solid). Размеры: 16 / 20 / 24. */
export function Icon({
  name,
  size = 20,
  className,
  title,
}: {
  name: IconName | string;
  size?: 16 | 20 | 24 | 28 | 32 | 40;
  className?: string;
  title?: string;
}) {
  const d = PATHS[name] ?? PATHS.box;
  const isDots = name === 'more';
  return (
    <svg
      className={cn('icon block shrink-0', className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={isDots ? 3 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      <path d={d} />
    </svg>
  );
}

/** Значки точек клуба. Компьютеров среди них нет — ПК-зал подключается через приложение Tillo для клубов */
export const STATION_ICONS = ['station', 'gamepad', 'billiard', 'vr'] as const;

export function stationIcon(icon: string | null | undefined): IconName {
  return (STATION_ICONS as readonly string[]).includes(icon ?? '') ? (icon as IconName) : 'station';
}
