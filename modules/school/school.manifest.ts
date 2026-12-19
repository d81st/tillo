import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/** Учебный центр: курсы, группы, ученики, оплата за месяц, посещаемость */
export const SCHOOL_MODULE = defineModule({
  key: 'school',
  kind: 'direction',
  label: 'Учебный центр',
  description: 'Курсы и группы, расписание, оплата за месяц, посещаемость, оплата учителю',
  icon: 'book',
  requires: [],
  permissions: [
    // Небольшим учебным центром владелец часто управляет сам: курсы, группы, ученики. Деньги — касса
    { key: 'school.manage', roles: ['owner', 'admin', 'operator'] },
    { key: 'school.pay', roles: ['admin', 'operator'] },
    // Учитель (роль «мастер») — свои группы и посещаемость
    { key: 'school.own', roles: ['admin', 'master'] },
    // Вернуть переплату за обучение из кассы — по умолчанию только администратор
    { key: 'school.refund', roles: ['admin'] },
  ],
});
