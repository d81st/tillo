import { rpc } from '@/shared/rpc';
import { liveData } from '@/solid/shared/hooks';

/** Настройки бизнеса для экранов (бар, ревизия, карточка клиента, окна долга): одно описание и один общий запрос */
export const businessSettings = liveData({ queryKey: ['settings.business'], fetch: () => rpc.settings.business(), topics: ['settings'] });
