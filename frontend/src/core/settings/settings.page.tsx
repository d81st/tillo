import { lazy, Suspense, useRef, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { chipsScroll, spinner, useScrollToActive } from '../../shared/ui';
import { screens, type SettingsCtx } from '../../shared/screens';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import BusinessTab from './components/BusinessTab';
import AccountTab from './components/AccountTab';
import DevicesTab from './components/DevicesTab';
import ModulesTab from './components/ModulesTab';
import { PayIntegrationsTab } from '../payments';
import { SubscriptionTab } from '../billing';
import TelegramBotCard from './components/TelegramBot';

/** Вкладки и карточки модулей отраслей (точки, тарифы, услуги, столы кафе, ПК-зал) — код грузится, когда открыли */
const MODULE_TABS = screens().flatMap((s) => (s.settingsTabs ?? []).map((t) => ({ ...t, Component: lazy(t.load) })));
const MODULE_CARDS = screens().flatMap((s) => (s.settingsCards ?? []).map((c) => ({ ...c, Component: lazy(c.load) })));

interface TabDef {
  value: string;
  label: string;
  order: number;
  render: () => ReactNode;
}

const lazyTab = (C: LazyExoticComponent<ComponentType>) => () => (
  <Suspense fallback={<div className="flex justify-center py-10"><span className={spinner} aria-label="Загрузка" /></div>}>
    <C />
  </Suspense>
);

export default function SettingsPage() {
  const { can, canAny, hasModule, user } = useAuth();
  const ctx: SettingsCtx = { user: user ?? null, can, canAny, hasModule };
  // Подписку смотрят те, кто управляет бизнесом; у бизнеса «без ограничения» вкладка не нужна
  const showSubscription = (user?.role === 'owner' || user?.role === 'admin') && !!user.subscription && user.subscription.state !== 'free';
  const [params, setParams] = useSearchParams();
  const tabs: TabDef[] = [
    ...(canAny('settings.manage', 'reports.view')
      ? [
          {
            value: 'business',
            label: 'Клуб',
            order: 10,
            render: () => (
              <>
                <BusinessTab />
                {hasModule('telegram') && <TelegramBotCard />}
              </>
            ),
          },
          { value: 'modules', label: 'Модули', order: 20, render: () => <ModulesTab /> },
        ]
      : []),
    ...(canAny('settings.manage')
      ? [
          { value: 'devices', label: 'Устройства', order: 80, render: () => <DevicesTab /> },
          { value: 'payments', label: 'Оплата и чеки', order: 81, render: () => <PayIntegrationsTab /> },
        ]
      : []),
    ...(showSubscription ? [{ value: 'subscription', label: 'Подписка', order: 90, render: () => <SubscriptionTab /> }] : []),
    { value: 'account', label: 'Аккаунт', order: 100, render: () => <AccountTab /> },
    ...MODULE_TABS.filter((t) => t.visible(ctx)).map((t) => ({ value: t.value, label: t.label, order: t.order, render: lazyTab(t.Component) })),
  ].sort((a, b) => a.order - b.order);
  const requested = params.get('tab');
  const tab = tabs.find((t) => t.value === requested)?.value ?? tabs[0].value;
  const listRef = useRef<HTMLDivElement>(null);
  useScrollToActive(listRef, true, tab);
  const cards = MODULE_CARDS.filter((c) => c.tab === tab && c.visible(ctx));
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
      {tabs.map((t) => (
        <TabsContent
          key={t.value}
          value={t.value}
          className={
            t.value === 'business'
              ? 'flex flex-col gap-[14px] [&>[data-slot=card]]:m-0 lg:block lg:columns-[2_420px] lg:gap-x-4 lg:[&>[data-slot=card]]:mb-4 lg:[&>[data-slot=card]]:break-inside-avoid'
              : 'contents'
          }
        >
          {tab === t.value && (
            <>
              {t.render()}
              {cards.map((c, i) => {
                const C = c.Component;
                return (
                  <Suspense key={i} fallback={null}>
                    <C />
                  </Suspense>
                );
              })}
            </>
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}
