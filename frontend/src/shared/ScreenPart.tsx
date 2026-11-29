import { lazy, Suspense, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import type { PartLoader } from './screens';

// Один ленивый компонент на загрузчик: иначе при каждой отрисовке часть грузилась бы заново
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cache = new Map<PartLoader<any>, LazyExoticComponent<ComponentType<any>>>();

/** Часть модуля внутри экрана ядра (карточка отчёта, раздел карточки клиента): код грузится, когда часть показали */
export function ScreenPart<P extends object>({ load, props, fallback = null }: { load: PartLoader<P>; props: P; fallback?: ReactNode }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let C = cache.get(load) as LazyExoticComponent<ComponentType<any>> | undefined;
  if (!C) {
    C = lazy(load);
    cache.set(load, C);
  }
  return (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}
