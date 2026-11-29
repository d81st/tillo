import { registerBotSection, registerTelegramTick } from '../../core/telegram/index.js';
import { schoolRemindTick } from './school.notify.js';
import { hasSchoolKids, parentScreen } from './school.parent.js';

export { schoolRouter } from './school.routes.js';

// Напоминание родителям об оплате — в общем расписании рассылок Telegram
registerTelegramTick('учебный центр: напоминание об оплате', schoolRemindTick);
// «📚 Учёба» в боте: дети, расписание, посещаемость и сколько к оплате
registerBotSection({ button: '📚 Учёба', has: hasSchoolKids, screen: parentScreen });
/** Часть отчёта модуля (подключение — src/modules.ts) */
export { schoolReport } from './school.report.js';
