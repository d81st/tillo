import { QueryClient } from '@tanstack/query-core';
import { apiEvents, getToken } from '../../shared/api';

/**
 * Общий кэш данных экранов — TanStack Query (docs/SHELL_PLAN.md, шаг 4.1; учебник, глава 24). Экраны его напрямую не
 * трогают: загрузка идёт через createLiveQuery (solid/shared/hooks.ts), которая держит запрос в этом кэше. Сюда же
 * со следующего шага роутер кладёт данные раздела до перехода.
 *
 * Свои правила поверх кэша — в createLiveQuery: живые темы сервера, опрос без канала, скрытая вкладка, слияние строк.
 * Поэтому у Query выключено всё, что делало бы то же самое по-своему (обновление при фокусе и при появлении сети,
 * повторы при ошибке). Режим сети — «всегда»: без связи запрос всё равно уходит, и service worker отдаёт последнюю
 * копию (офлайн-режим, apps/desk/public/sw.js); иначе Query сам приостановил бы запрос и копия не понадобилась бы.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      networkMode: 'always',
      // Данные кладутся в хранилище экрана копией (reconcile), общий кэш не меняется на месте — сравнивать нечего
      structuralSharing: false,
    },
  },
});

// Выход из аккаунта: данные прежнего входа не должны достаться следующему
apiEvents.addEventListener('token', () => {
  if (!getToken()) queryClient.clear();
});
