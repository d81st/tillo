import { send, type BotSection } from '../../core/telegram/index.js';
import { hasSchoolKids, parentScreen } from './school.parent.js';

const BTN_STUDY = '📚 Учёба';

/** Раздел бота «Учёба» для родителя: дети, расписание, посещаемость и сколько к оплате */
export const schoolBot: BotSection = {
  module: 'school',
  menu: async (link) => (link.phone && (await hasSchoolKids(link.phone)) ? [BTN_STUDY] : null),
  commands: [{ button: BTN_STUDY, run: async (chatId, link) => void (await send(chatId, await parentScreen(link.phone))) }],
};
