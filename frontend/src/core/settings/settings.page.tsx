import { useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { chipsScroll, useScrollToActive } from '../../shared/ui';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import BusinessTab from './components/BusinessTab';
import StationsTab from './components/StationsTab';
import RatesTab from './components/RatesTab';
import AccountTab from './components/AccountTab';
import DevicesTab from './components/DevicesTab';
import ModulesTab from './components/ModulesTab';
import ServicesTab from './components/ServicesTab';
import TablesTab from './components/TablesTab';
import { PayIntegrationsTab } from '../payments';
import { SubscriptionTab } from '../billing';
import TelegramBotCard from './components/TelegramBot';
import { PlanEditor } from '../plan';
import { PcHallCard } from '../../industries/pchall';

type Tab = 'business' | 'modules' | 'pchall' | 'services' | 'tables' | 'stations' | 'plan' | 'rates' | 'devices' | 'payments' | 'subscription' | 'account';

export default function SettingsPage() {
  const { can, canAny, hasModule, user } = useAuth();
  // У ПК-клуба компьютеры ведёт касса зала, а не «точки» сайта: подключение и статусы — на своей вкладке,
  // которая не зависит от модуля «Точки» (у клуба без приставок он выключен)
  const pcClub = user?.industry === 'pc_club';
  // Подписку смотрят те, кто управляет бизнесом; у бизнеса «без ограничения» вкладка не нужна
  const showSubscription = (user?.role === 'owner' || user?.role === 'admin') && !!user.subscription && user.subscription.state !== 'free';
  const [params, setParams] = useSearchParams();
  const tabs: Array<{ value: Tab; label: string }> = [
    ...(canAny('settings.manage', 'reports.view') ? [{ value: 'business' as Tab, label: 'Клуб' }, { value: 'modules' as Tab, label: 'Модули' }] : []),
    ...(pcClub && canAny('settings.manage', 'reports.view') ? [{ value: 'pchall' as Tab, label: 'ПК-зал' }] : []),
    ...(canAny('services.manage') && hasModule('salon') ? [{ value: 'services' as Tab, label: 'Услуги' }] : []),
    ...(canAny('tables.manage') && hasModule('cafe') ? [{ value: 'tables' as Tab, label: 'Столы' }] : []),
    ...(canAny('stations.manage') && hasModule('stations') ? [{ value: 'stations' as Tab, label: 'Точки' }, { value: 'plan' as Tab, label: 'План зала' }, { value: 'rates' as Tab, label: 'Тарифы' }] : []),
    ...(canAny('settings.manage') ? [{ value: 'devices' as Tab, label: 'Устройства' }, { value: 'payments' as Tab, label: 'Оплата и чеки' }] : []),
    ...(showSubscription ? [{ value: 'subscription' as Tab, label: 'Подписка' }] : []),
    { value: 'account', label: 'Аккаунт' },
  ];
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = tabs.find((t) => t.value === requested)?.value ?? tabs[0].value;
  const listRef = useRef<HTMLDivElement>(null);
  useScrollToActive(listRef, true, tab);
  return (
    <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })} className={`flex flex-col gap-2.5 settings-page tab-${tab}`}>
      {tabs.length > 1 && (
        <TabsList ref={listRef} variant="chips" aria-label="Разделы настроек" className={cn(chipsScroll)}>
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      )}
      <TabsContent value="business" className="flex flex-col gap-[14px] [&>[data-slot=card]]:m-0 lg:block lg:columns-[2_420px] lg:gap-x-4 lg:[&>[data-slot=card]]:mb-4 lg:[&>[data-slot=card]]:break-inside-avoid">
        <BusinessTab />
        {hasModule('telegram') && <TelegramBotCard />}
      </TabsContent>
      <TabsContent value="modules" className="contents"><ModulesTab /></TabsContent>
      <TabsContent value="pchall" className="contents">{tab === 'pchall' && <PcHallCard manage={can('settings.manage')} />}</TabsContent>
      <TabsContent value="services" className="contents"><ServicesTab /></TabsContent>
      <TabsContent value="tables" className="contents"><TablesTab /></TabsContent>
      <TabsContent value="stations" className="contents"><StationsTab /></TabsContent>
      <TabsContent value="plan" className="contents"><PlanEditor /></TabsContent>
      <TabsContent value="rates" className="contents"><RatesTab /></TabsContent>
      <TabsContent value="devices" className="contents"><DevicesTab /></TabsContent>
      <TabsContent value="payments" className="contents"><PayIntegrationsTab /></TabsContent>
      <TabsContent value="subscription" className="contents">{tab === 'subscription' && <SubscriptionTab />}</TabsContent>
      <TabsContent value="account" className="contents"><AccountTab /></TabsContent>
    </Tabs>
  );
}
