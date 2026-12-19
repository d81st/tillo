/** @jsxImportSource solid-js */
import { lazy, Suspense, type Component, type JSX } from 'solid-js';
import type { SolidPartLoader } from '../../shared/screens';

// Один ленивый компонент на загрузчик: иначе при каждом показе часть грузилась бы заново
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cache = new Map<SolidPartLoader<any>, Component<any>>();

/**
 * Часть модуля внутри экрана ядра на Solid (как shared/ScreenPart.tsx у React): код грузится, когда часть показали.
 * props передаются как есть — геттеры остаются живыми, часть обновляется вместе с экраном.
 */
export function ScreenPart<P extends object>(props: { load: SolidPartLoader<P>; props: P; fallback?: JSX.Element }) {
  let C = cache.get(props.load) as Component<P> | undefined;
  if (!C) {
    C = lazy(props.load as () => Promise<{ default: Component<P> }>);
    cache.set(props.load, C);
  }
  const Part = C;
  return <Suspense fallback={props.fallback}>{Part(props.props)}</Suspense>;
}
