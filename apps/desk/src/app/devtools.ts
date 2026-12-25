import { lazy } from 'solid-js';

/** Инструменты разработчика Router и Query — только при разработке; в сборке для прода ветки нет */
export const Devtools = import.meta.env.DEV ? lazy(() => import('./DevtoolsPanel')) : null;
