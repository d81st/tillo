import type { IconName } from './icon-paths';

/** Значки точек (стол, приставка, бильярд, VR) — без разметки, общие для React и Solid */
export const STATION_ICONS = ['station', 'gamepad', 'billiard', 'vr'] as const;

export function stationIcon(icon: string | null | undefined): IconName {
  return (STATION_ICONS as readonly string[]).includes(icon ?? '') ? (icon as IconName) : 'station';
}
