import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Салон: мастера, услуги, запись и очередь */
export const SALON_MODULE = defineModule({
  key: 'salon',
  kind: 'direction',
  label: 'Салон',
  description: 'Мастера и услуги, запись по времени и живая очередь, процент мастеру',
  icon: 'scissors',
  requires: [],
  permissions: [
    // Вся запись и очередь; только свои визиты (мастер); принимать оплату визита; услуги и мастера
    { key: 'visits.manage', roles: ['admin', 'operator'] },
    { key: 'visits.own', roles: ['admin', 'master'] },
    { key: 'visits.pay', roles: ['admin', 'operator'] },
    // Отменить оплату: деньги назад, визит снова ждёт оплаты
    { key: 'visits.void', roles: ['admin'] },
    { key: 'services.manage', roles: ['owner', 'admin'] },
  ],
});
