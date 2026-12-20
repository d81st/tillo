import { onCleanup, onMount } from 'solid-js';
import { onlineManager } from '@tanstack/query-core';
import { TanstackQueryDevtools } from '@tanstack/query-devtools';
import { TanStackRouterDevtools } from '@tanstack/solid-router-devtools';
import type { AnyRouter } from '@tanstack/solid-router';
import { queryClient } from '../solid/shared/query';

/**
 * Инструменты разработчика TanStack — только при `npm run dev` (корень подключает этот файл только в режиме разработки,
 * в сборку для прода он не попадает): маршруты и их загрузка (Router) и кэш данных экранов (Query).
 */
export default function Devtools(props: { router: AnyRouter }) {
  let host!: HTMLDivElement;
  onMount(() => {
    const q = new TanstackQueryDevtools({ client: queryClient, queryFlavor: 'TanStack Query', version: '5', onlineManager, buttonPosition: 'bottom-left' });
    q.mount(host);
    onCleanup(() => q.unmount());
  });
  return (
    <>
      <TanStackRouterDevtools router={props.router} position="bottom-right" />
      <div ref={host} />
    </>
  );
}
