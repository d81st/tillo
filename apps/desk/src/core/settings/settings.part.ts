import { rpc } from '@/shared/rpc';

/**
 * Сохранить свои поля настроек бизнеса из карточки модуля (брони, старт с опозданием). Сервер ждёт название,
 * телефон, адрес и часы в каждом сохранении — берём их свежими, чтобы не затереть то, что поменяли рядом.
 */
export async function saveBusinessPart(fields: Partial<Parameters<typeof rpc.settings.saveBusiness>[0]>): Promise<void> {
  const cur = await rpc.settings.business();
  await rpc.settings.saveBusiness({ name: cur.name, phone: cur.phone, address: cur.address, openTime: cur.openTime, closeTime: cur.closeTime, ...fields });
}
