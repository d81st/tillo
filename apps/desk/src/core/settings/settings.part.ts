import type { BusinessSettings } from './settings.types';
import * as settingsApi from './settings.api';

/**
 * Сохранить свои поля настроек бизнеса из карточки модуля (брони, старт с опозданием). Сервер ждёт название,
 * телефон, адрес и часы в каждом сохранении — берём их свежими, чтобы не затереть то, что поменяли рядом.
 */
export async function saveBusinessPart(fields: Partial<BusinessSettings>): Promise<void> {
  const cur = await settingsApi.getBusiness<BusinessSettings>();
  await settingsApi.updateBusiness({ name: cur.name, phone: cur.phone, address: cur.address, openTime: cur.openTime, closeTime: cur.closeTime, ...fields });
}
