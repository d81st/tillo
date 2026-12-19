import { defineModule } from '../../../apps/hub/src/catalog/manifest.js';

/** Клуб: точки (столы, приставки) с таймерами, тарифы, пакеты, сессии, турниры */
export const STATIONS_MODULE = defineModule({
  key: 'stations',
  kind: 'direction',
  label: 'Точки',
  description: 'Столы и приставки с таймерами, тарифы, пакеты, история сессий',
  icon: 'grid',
  requires: [],
  permissions: [
    // Сессии и точки работали и до модулей без привязки к включённости — так и оставляем
    { key: 'session.start', roles: ['admin', 'operator'], gated: false },
    { key: 'session.close', roles: ['admin', 'operator'], gated: false },
    // Отменять сессии, продажи и ошибочные оплаты долгов
    { key: 'session.void', roles: ['admin'], gated: false },
    { key: 'stations.manage', roles: ['owner', 'admin'], gated: false },
    // Турниры: создать, записать участников, сетка, результаты
    { key: 'tournaments.manage', roles: ['owner', 'admin', 'operator'] },
  ],
});
