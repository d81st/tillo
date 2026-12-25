import { defineModule } from '../../apps/hub/src/catalog/manifest.js';

/**
 * Автоэкспертиза: дела офиса — автомобиль, клиент, эксперт, статус и оплата заключения в общую кассу.
 * Перенос из отдельного приложения AvtoExpert Pro (мастер заключения, оценка по MBS-15, документ .docx) — следующими
 * частями плана (docs/archive/EXPERTISE_PLAN.md).
 */
export const EXPERTISE_MODULE = defineModule({
  key: 'expertise',
  kind: 'direction',
  label: 'Автоэкспертиза',
  description: 'Дела автоэкспертизы: автомобиль, эксперт, статусы, оплата заключения в общую кассу',
  icon: 'scan',
  requires: [],
  permissions: [
    // Небольшим офисом владелец часто управляет сам: принимает дела, назначает экспертов. Деньги — касса
    { key: 'expertise.manage', roles: ['owner', 'admin', 'operator'] },
    { key: 'expertise.pay', roles: ['admin', 'operator'] },
    // Эксперт (роль «мастер») — свои дела: осмотр, подготовка заключения, «готово к выдаче»
    { key: 'expertise.own', roles: ['admin', 'master'] },
  ],
});
