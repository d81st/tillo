import type { rpc } from '@/shared/rpc';

/** Настройки бизнеса — тип с сервера (`apps/hub/src/core/lib/settings.ts`, `rpc.settings.business`) */
export type BusinessSettings = Awaited<ReturnType<typeof rpc.settings.business>>;

/** Тарифный план и пакет — типы с сервера (`apps/hub/src/core/settings/settings.types.ts`) */
export type RatePlan = Awaited<ReturnType<typeof rpc.settings.ratePlans.list>>[number];

export type Package = Awaited<ReturnType<typeof rpc.settings.packages.list>>[number];

