import type { ComponentType } from 'react';
import type { Component } from 'solid-js';

/**
 * Страница на Solid в реестре экранов (`load: solidPage(() => import('./x.page.solid'))`): по первому открытию
 * грузятся сама страница и мост в оболочку React (island.tsx) — в общий файл сайта Solid не попадает.
 */
export function solidPage<P extends object>(load: () => Promise<{ default: Component<P> }>): () => Promise<{ default: ComponentType<P> }> {
  return () =>
    Promise.all([import('./island'), load()]).then(([{ islandOf }, m]) => ({ default: islandOf(m.default) }));
}
