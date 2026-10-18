import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../shared/auth';
import { Chips } from '../shared/ui';
import BusinessTab from './settings/BusinessTab';
import StationsTab from './settings/StationsTab';
import RatesTab from './settings/RatesTab';
import AccountTab from './settings/AccountTab';
import ModulesTab from './settings/ModulesTab';
import TelegramBotCard from '../components/TelegramBot';
import PlanEditor from '../components/plan/PlanEditor';

type Tab = 'business' | 'modules' | 'stations' | 'plan' | 'rates' | 'account';

export default function SettingsPage() {
  const { canAny, hasModule } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs: Array<{ value: Tab; label: string }> = [
    ...(canAny('settings.manage', 'reports.view') ? [{ value: 'business' as Tab, label: 'Клуб' }, { value: 'modules' as Tab, label: 'Модули' }] : []),
    ...(canAny('stations.manage') && hasModule('stations') ? [{ value: 'stations' as Tab, label: 'Точки' }, { value: 'plan' as Tab, label: 'План зала' }, { value: 'rates' as Tab, label: 'Тарифы' }] : []),
    { value: 'account', label: 'Аккаунт' },
  ];
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = tabs.find((t) => t.value === requested)?.value ?? tabs[0].value;
  return (
    <div className={`flex flex-col gap-2.5 settings-page tab-${tab}`}>
      {tabs.length > 1 && <Chips scroll value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} options={tabs} />}
      {tab === 'business' && (
        <div className="flex flex-col gap-[14px] [&>[data-slot=card]]:m-0 lg:block lg:columns-[2_420px] lg:gap-x-4 lg:[&>[data-slot=card]]:mb-4 lg:[&>[data-slot=card]]:break-inside-avoid">
          <BusinessTab />
          {hasModule('telegram') && <TelegramBotCard />}
        </div>
      )}
      {tab === 'modules' && <ModulesTab />}
      {tab === 'stations' && <StationsTab />}
      {tab === 'plan' && <PlanEditor />}
      {tab === 'rates' && <RatesTab />}
      {tab === 'account' && <AccountTab />}
    </div>
  );
}
