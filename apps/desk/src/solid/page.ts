import type { Component } from 'solid-js';

/**
 * Страница на Solid в реестре экранов (`load: solidPage(() => import('./x.page.solid'))`): код страницы грузится по
 * первому открытию. Оболочка теперь сама на Solid (app/root.solid.tsx) — обёртка ничего не добавляет и оставлена,
 * чтобы описания экранов модулей не менялись.
 */
export function solidPage<P extends object>(load: () => Promise<{ default: Component<P> }>): () => Promise<{ default: Component<P> }> {
  return load;
}
