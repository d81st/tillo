import { lazy } from 'solid-js';

/**
 * Инструменты разработчика Router и Query — только при разработке; в сборке для прода ветки нет.
 * Отдельным .ts-файлом: import.meta.env Vite подставляет через esbuild, а он разбирает только обычный TypeScript
 * (файлы *.solid.tsx собирает компилятор Solid — vite.config.ts).
 */
export const Devtools = import.meta.env.DEV ? lazy(() => import('./devtools.solid')) : null;
