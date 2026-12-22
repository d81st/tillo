import { createSignal, Match, Show, Switch } from 'solid-js';
import { useAuth } from '../../solid/shared/auth';
import { useLocation, useNavigate } from '../../solid/shared/router';
import { plural, ROLE_LABELS } from '../../shared/format';
import { createLiveQuery } from '../../solid/shared/hooks';
import { Icon } from '../../solid/shared/icons.solid';
import { ErrorState, Sheet, Skeleton } from '../../solid/shared/ui';
import type { PlatformBusiness } from '../account';
import { KpiCard } from '../reports/components/KpiCard.solid';
import PlatformBillingTab from '../billing/components/PlatformBillingTab.solid';
import AccountTab from '../settings/components/AccountTab.solid';
import { app, appHeader, appMain, hdrBusiness, hdrRow, hdrSection, hdrSub, hdrTitle } from '../../app/shell';
import { Alert } from '../../solid/components/ui/parts.solid';
import { Tabs } from '../../solid/components/ui/tabs.solid';
import { avatarVariants } from '../../components/ui/classes';
import { cn } from '@/lib/utils';
import { BusinessSheet, CredentialsSheet, type Credentials } from './components/BusinessSheets.solid';
import PlatformBusinesses from './components/PlatformBusinesses.solid';
import AlertsStatus from './components/AlertsStatus.solid';
import PlatformPerformance from './components/PlatformPerformance.solid';
import PlatformDemos from './components/PlatformDemos.solid';
import { ActiveLogins, ClosedLogins } from './components/PlatformLogins.solid';
import { rpc } from '../../shared/rpc';

type Tab = 'businesses' | 'billing' | 'logins' | 'closed' | 'performance' | 'demo';
const TABS: Tab[] = ['businesses', 'billing', 'logins', 'closed', 'performance', 'demo'];

/**
 * Администратор системы: регистрирует бизнесы, блокирует их, сбрасывает пароль владельца и видит входы.
 * Сводка сверху, дальше — вкладки, чтобы длинный список входов не прятал бизнесы.
 */
export default function PlatformPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const tab = (): Tab => {
    const t = new URLSearchParams(location().search).get('tab') as Tab | null;
    return t && TABS.includes(t) ? t : 'businesses';
  };
  const data = createLiveQuery({ queryKey: ['platform.businesses'], fetch: () => rpc.platform.businesses(), pollMs: 60000 });
  const security = createLiveQuery({ queryKey: ['platform.security'], fetch: () => rpc.platform.security(), pollMs: 20000, key: 'userId' });
  const [edit, setEdit] = createSignal<PlatformBusiness | 'new' | null>(null);
  const [creds, setCreds] = createSignal<Credentials | null>(null);
  const [account, setAccount] = createSignal(false);
  const businesses = () => data.data() ?? [];
  const sec = () => security.data();

  const active = () => businesses().filter((b) => b.status === 'active').length;
  const blocked = () => businesses().length - active();
  // Кому скоро писать про оплату: пробный период и срок оплаты кончаются или уже вышли
  const ending = () =>
    businesses().filter(
      (b) =>
        b.status === 'active' &&
        (b.subscription.state === 'grace' || b.subscription.state === 'expired' || ((b.subscription.state === 'trial' || b.subscription.state === 'paid') && (b.subscription.daysLeft ?? 99) <= 5)),
    ).length;
  const staff = () => businesses().reduce((s, b) => s + b.staffCount, 0);
  const devices = () => sec()?.people.reduce((s, p) => s + p.devices.length, 0) ?? 0;

  return (
    <div class={app}>
      <header class={appHeader}>
        <div class={hdrRow}>
          <div class={hdrTitle}>
            <div class={hdrSection}>Администрирование</div>
            <div class={hdrSub}>
              <span class={hdrBusiness}>Администратор системы · {user()?.username}</span>
            </div>
          </div>
          {/* Аккаунт (и выход) — всегда в шапке: бокового меню у платформы нет */}
          <button type="button" data-slot="avatar" class={cn(avatarVariants({ tone: 'solid', size: 'sm' }), 'ml-auto')} onClick={() => setAccount(true)} aria-label="Аккаунт">
            <Icon name="user" size={20} />
          </button>
        </div>
      </header>
      <main class={appMain}>
        <div class="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
          <div class="grid grid-cols-2 gap-2.5 min-[900px]:grid-cols-4">
            <KpiCard
              icon="store"
              label="Бизнесы"
              value={data.data() ? businesses().length : '…'}
              footnote={data.data() ? `работают ${active()}${blocked() ? ` · заблокировано ${blocked()}` : ''}${ending() ? ` · подписка кончается: ${ending()}` : ''}` : undefined}
            />
            <KpiCard icon="users" label="Сотрудники" value={data.data() ? staff() : '…'} footnote="во всех бизнесах" />
            <KpiCard
              icon="shield"
              label="Сейчас в системе"
              tone={sec()?.totals.online ? 'in' : undefined}
              value={sec() ? sec()!.totals.online : '…'}
              footnote={sec() ? `из ${sec()!.totals.people} с открытым входом` : undefined}
            />
            <KpiCard
              icon="lock"
              label="Открытые входы"
              value={sec() ? sec()!.totals.openSessions : '…'}
              footnote={sec() ? `на ${devices()} ${plural(devices(), 'устройстве', 'устройствах', 'устройствах')}` : undefined}
            />
          </div>

          <Show when={sec()?.locked.length}>
            <Alert variant="warning">
              <Icon name="lock" size={20} />
              <span>
                Вход заблокирован после неверных паролей:{' '}
                {sec()!
                  .locked.map((l) => `${l.username} (${l.businessName ?? 'система'}, ${ROLE_LABELS[l.role] ?? l.role})`)
                  .join(', ')}
              </span>
            </Alert>
          </Show>

          <AlertsStatus />

          <Tabs
            value={tab()}
            onChange={(v) => navigate(v === 'businesses' ? location().pathname : `${location().pathname}?tab=${v}`, { replace: true })}
            class="flex flex-col gap-3"
            listLabel="Разделы администрирования"
            listClass="min-[900px]:max-w-[640px]"
            items={[
              { value: 'businesses', label: `Бизнесы${data.data() ? ` · ${businesses().length}` : ''}` },
              { value: 'billing', label: 'Подписка' },
              { value: 'logins', label: `Входы${sec() ? ` · ${sec()!.totals.people}` : ''}` },
              { value: 'closed', label: `Закрытые${sec() ? ` · ${sec()!.closed.length}` : ''}` },
              { value: 'performance', label: 'Скорость' },
              { value: 'demo', label: 'Демо' },
            ]}
          >
            {(value) => (
              <Switch>
                <Match when={value === 'businesses'}>
                  <Show when={data.error()}>
                    <ErrorState message={data.error()} onRetry={data.refresh} />
                  </Show>
                  <Show when={data.data()} fallback={<Show when={data.loading()}>{<Skeleton lines={5} />}</Show>}>
                    <PlatformBusinesses businesses={businesses()} onCreate={() => setEdit('new')} onRename={setEdit} onCredentials={setCreds} onChanged={() => void data.refresh()} />
                  </Show>
                </Match>
                <Match when={value === 'billing'}>
                  <PlatformBillingTab />
                </Match>
                <Match when={value === 'logins'}>
                  <p class="mb-3 text-[13px] text-muted-foreground">
                    Кто может войти без пароля и с каких устройств. Одна строка — один сотрудник; нажмите, чтобы увидеть устройства. Данные клиентов и кассы сюда не попадают.
                  </p>
                  <Show when={security.error()}>
                    <ErrorState message={security.error()} onRetry={security.refresh} />
                  </Show>
                  <Show when={sec()} fallback={<Show when={security.loading()}>{<Skeleton lines={5} />}</Show>}>
                    {(v) => <ActiveLogins view={v()} />}
                  </Show>
                </Match>
                <Match when={value === 'demo'}>
                  <PlatformDemos />
                </Match>
                <Match when={value === 'performance'}>
                  <PlatformPerformance />
                </Match>
                <Match when={value === 'closed'}>
                  <p class="mb-3 text-[13px] text-muted-foreground">Входы, закрытые за последние 7 дней: выход, смена пароля, смена бизнеса, блокировка.</p>
                  <Show when={security.error()}>
                    <ErrorState message={security.error()} onRetry={security.refresh} />
                  </Show>
                  <Show when={sec()} fallback={<Show when={security.loading()}>{<Skeleton lines={5} />}</Show>}>
                    {(v) => <ClosedLogins view={v()} />}
                  </Show>
                </Match>
              </Switch>
            )}
          </Tabs>
        </div>
      </main>
      <Show when={edit()} keyed>
        {(e) => (
          <BusinessSheet
            business={e === 'new' ? null : e}
            onClose={() => setEdit(null)}
            onSaved={() => {
              setEdit(null);
              void data.refresh();
            }}
            onCreated={(c) => {
              setEdit(null);
              setCreds(c);
              void data.refresh();
            }}
          />
        )}
      </Show>
      <Show when={creds()} keyed>
        {(c) => <CredentialsSheet c={c} onClose={() => setCreds(null)} />}
      </Show>
      <Show when={account()}>
        <Sheet title="Аккаунт" onClose={() => setAccount(false)}>
          <AccountTab />
        </Sheet>
      </Show>
    </div>
  );
}
