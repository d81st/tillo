import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Гостиница: номера, брони, заезд и выезд, оплата ночей */
export const HOTEL_MODULE = defineModule({
  key: 'hotel',
  kind: 'direction',
  label: 'Гостиница',
  description: 'Номера и ночи. Гость в общей базе, оплата в общую кассу, выручка отдельно от бара',
  icon: 'moon',
  requires: [],
  permissions: [
    { key: 'hotel.manage', roles: ['admin', 'operator'] },
    { key: 'hotel.pay', roles: ['admin', 'operator'] },
    // Отменить оплату выезда: деньги назад, счёт снова ждёт оплаты
    { key: 'hotel.void', roles: ['admin'] },
  ],
});
