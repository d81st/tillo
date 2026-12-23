import { createEffect, createMemo, For, lazy, on, Suspense, type Component } from 'solid-js';
import { cn } from '@/lib/utils';
import { screens, type SettingsCtx } from '../../shared/screens';
import { spinner } from '../../shared/ui/classes';
import { chipsScroll } from '../../solid/shared/ui';
import { scrollToActive } from '../../solid/shared/ui/fields.solid';
import { useAuth } from '../../solid/shared/auth';
import { useLocation, useNavigate } from '../../solid/shared/router';
import { ScreenPart } from '../../solid/shared/ScreenPart.solid';
import { Tabs } from '../../solid/components/ui/tabs.solid';
import BusinessTab from './components/BusinessTab.solid';
import ModulesTab from './components/ModulesTab.solid';

const loading = () => (
  <div class="flex justify-center py-10">
    <span class={spinner} aria-label="Загрузка" />
  </div>
);

interface TabDef {
  value: string;
  label: string;
  order: number;
  visible: (c: SettingsCtx) => boolean;
  view: Component;
}

const manages = (c: SettingsCtx) => c.canAny('settings.manage', 'reports.view');

/**
 * Вкладки ядра. «Клуб» и «Модули» — в коде страницы (открываются чаще всего); остальные грузятся, когда их открыли.
 * Вкладки и карточки модулей отраслей приходят из реестра экранов.
 */
const CORE_TABS: TabDef[] = [
  { value: 'business', label: 'Бизнес', order: 10, visible: manages, view: BusinessTab },
  { value: 'modules', label: 'Модули', order: 20, visible: manages, view: ModulesTab },
  { value: 'devices', label: 'Устройства', order: 80, visible: (c) => c.canAny('settings.manage'), view: lazy(() => import('./components/DevicesTab.solid')) },
  { value: 'payments', label: 'Оплата и чеки', order: 81, visible: (c) => c.canAny('settings.manage'), view: lazy(() => import('../payments/components/PayIntegrationsTab.solid')) },
  { value: 'brand', label: 'Фирменный стиль', order: 85, visible: (c) => c.canAny('settings.manage'), view: lazy(() => import('../brand/components/BrandTab.solid')) },
  { value: 'api', label: 'API', order: 86, visible: (c) => c.user?.role === 'owner' || c.user?.role === 'admin', view: lazy(() => import('../api/components/ApiTab.solid')) },
  {
    value: 'subscription',
    label: 'Подписка',
    order: 90,
    // Подписку смотрят те, кто управляет бизнесом; у бизнеса «без ограничения» вкладка не нужна
    visible: (c) => (c.user?.role === 'owner' || c.user?.role === 'admin') && !!c.user.subscription && c.user.subscription.state !== 'free',
    view: lazy(() => import('../billing/components/SubscriptionTab.solid')),
  },
  { value: 'account', label: 'Аккаунт', order: 100, visible: () => true, view: lazy(() => import('./components/AccountTab.solid')) },
];

/** Вкладки модулей отраслей: код вкладки грузится, когда её открыли */
const MODULE_TABS: TabDef[] = screens().flatMap((s) =>
  (s.settingsTabs ?? []).map((t) => {
    const view: Component = () => <ScreenPart load={t.load} props={{}} fallback={loading()} />;
    return { value: t.value, label: t.label, order: t.order, visible: t.visible, view };
  }),
);
const MODULE_CARDS = screens().flatMap((s) => s.settingsCards ?? []);
const ALL_TABS = [...CORE_TABS, ...MODULE_TABS].sort((a, b) => a.order - b.order);

const BUSINESS_CLASS =
  'flex flex-col gap-[14px] [&>[data-slot=card]]:m-0 lg:block lg:columns-[2_420px] lg:gap-x-4 lg:[&>[data-slot=card]]:mb-4 lg:[&>[data-slot=card]]:break-inside-avoid';

/**
 * Настройки (как settings.page.tsx): вкладки ядра — клуб, модули, устройства, оплата и чеки, подписка, аккаунт — и вкладки
 * модулей отраслей; в конце вкладки — карточки модулей («Столы», «Брони» во вкладке «Клуб»). Вкладка — в адресе (?tab=).
 * Каждая вкладка — на живых данных своей темы: то, что поменяли в другом окне, другой сотрудник, планшет при подключении
 * или касса ПК-зала, появляется само; формы при этом не стирают то, что сейчас вводят.
 */
export default function SettingsPage() {
  const { user, can, canAny, hasModule } = useAuth();
  const ctx = (): SettingsCtx => ({ user: user(), can, canAny, hasModule });
  const location = useLocation();
  const navigate = useNavigate();
  // Список — из тех же объектов: вкладки не пересоздаются, пока набор прав тот же
  const tabs = createMemo(() => ALL_TABS.filter((t) => t.visible(ctx())), undefined, { equals: (a, b) => a.length === b.length && a.every((t, i) => t === b[i]) });
  const requested = () => new URLSearchParams(location().search).get('tab');
  const tab = () => tabs().find((t) => t.value === requested())?.value ?? tabs()[0].value;
  const cards = (value: string) => MODULE_CARDS.filter((c) => c.tab === value && c.visible(ctx()));
  let list: HTMLDivElement | undefined;
  createEffect(on(tab, () => scrollToActive(list)));

  return (
    <Tabs
      value={tab()}
      onChange={(v) => navigate(`${location().pathname}?tab=${encodeURIComponent(v)}`, { replace: true })}
      items={tabs().map((t) => ({ value: t.value, label: t.label }))}
      variant="chips"
      class={`flex flex-col gap-2.5 settings-page tab-${tab()}`}
      hideList={tabs().length <= 1}
      listLabel="Разделы настроек"
      listClass={cn(chipsScroll)}
      listRef={(el) => (list = el)}
      contentClass={(v) => (v === 'business' ? BUSINESS_CLASS : 'contents')}
    >
      {(value) => {
        const def = tabs().find((t) => t.value === value)!;
        const View = def.view;
        return (
          <>
            <Suspense fallback={loading()}>
              <View />
            </Suspense>
            <For each={cards(value)}>{(c) => <ScreenPart load={c.load} props={{}} />}</For>
          </>
        );
      }}
    </Tabs>
  );
}

