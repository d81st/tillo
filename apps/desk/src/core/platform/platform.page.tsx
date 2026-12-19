import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { plural, ROLE_LABELS } from '../../shared/format';
import { usePolling } from '../../shared/hooks';
import { Icon } from '../../shared/icons';
import { ErrorState, Sheet, Skeleton } from '../../shared/ui';
import type { PlatformBusiness } from '../account';
import { KpiCard } from '../reports';
import { PlatformBillingTab } from '../billing';
import { app, appHeader, appMain, hdrBusiness, hdrRow, hdrSection, hdrSub, hdrTitle } from '../../app/shell';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BusinessSheet, CredentialsSheet, type Credentials } from './components/BusinessSheets';
import PlatformBusinesses from './components/PlatformBusinesses';
import AlertsStatus from './components/AlertsStatus';
import PlatformAccount from './components/PlatformAccount';
import { ActiveLogins, ClosedLogins, type SecurityView } from './components/PlatformLogins';
import * as platformApi from './platform.api';

type Tab = 'businesses' | 'billing' | 'logins' | 'closed';

/**
 * Администратор системы: регистрирует бизнесы, блокирует их, сбрасывает пароль владельца и видит входы.
 * Сводка сверху, дальше — вкладки, чтобы длинный список входов не прятал бизнесы.
 */
export default function PlatformPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (['businesses', 'billing', 'logins', 'closed'].includes(params.get('tab') ?? '') ? params.get('tab') : 'businesses') as Tab;
  const data = usePolling(() => platformApi.listBusinesses<PlatformBusiness[]>(), 60000);
  const security = usePolling(() => platformApi.loadSecurity<SecurityView>(), 20000);
  const [edit, setEdit] = useState<PlatformBusiness | 'new' | null>(null);
  const [creds, setCreds] = useState<Credentials | null>(null);
  const [account, setAccount] = useState(false);
  const businesses = data.data ?? [];
  const sec = security.data;

  const active = businesses.filter((b) => b.status === 'active').length;
  const blocked = businesses.length - active;
  // Кому скоро писать про оплату: пробный период и срок оплаты кончаются или уже вышли
  const ending = businesses.filter((b) => b.status === 'active' && (b.subscription.state === 'grace' || b.subscription.state === 'expired' || ((b.subscription.state === 'trial' || b.subscription.state === 'paid') && (b.subscription.daysLeft ?? 99) <= 5))).length;
  const staff = businesses.reduce((s, b) => s + b.staffCount, 0);
  const devices = sec ? sec.people.reduce((s, p) => s + p.devices.length, 0) : 0;

  return (
    <div className={app}>
      <header className={appHeader}>
        <div className={hdrRow}>
          <div className={hdrTitle}>
            <div className={hdrSection}>Администрирование</div>
            <div className={hdrSub}>
              <span className={hdrBusiness}>Администратор системы · {user?.username}</span>
            </div>
          </div>
          {/* Аккаунт (и выход) — всегда в шапке: бокового меню у платформы нет */}
          <Avatar asChild tone="solid" size="sm" className="ml-auto">
            <button type="button" onClick={() => setAccount(true)} aria-label="Аккаунт">
              <Icon name="user" size={20} />
            </button>
          </Avatar>
        </div>
      </header>
      <main className={appMain}>
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
          <div className="grid grid-cols-2 gap-2.5 min-[900px]:grid-cols-4">
            <KpiCard
              icon="store"
              label="Бизнесы"
              value={data.data ? businesses.length : '…'}
              footnote={data.data ? `работают ${active}${blocked ? ` · заблокировано ${blocked}` : ''}${ending ? ` · подписка кончается: ${ending}` : ''}` : undefined}
            />
            <KpiCard icon="users" label="Сотрудники" value={data.data ? staff : '…'} footnote="во всех бизнесах" />
            <KpiCard
              icon="shield"
              label="Сейчас в системе"
              tone={sec?.totals.online ? 'in' : undefined}
              value={sec ? sec.totals.online : '…'}
              footnote={sec ? `из ${sec.totals.people} с открытым входом` : undefined}
            />
            <KpiCard
              icon="lock"
              label="Открытые входы"
              value={sec ? sec.totals.openSessions : '…'}
              footnote={sec ? `на ${devices} ${plural(devices, 'устройстве', 'устройствах', 'устройствах')}` : undefined}
            />
          </div>

          {sec && sec.locked.length > 0 && (
            <Alert variant="warning">
              <Icon name="lock" size={20} />
              <span>
                Вход заблокирован после неверных паролей:{' '}
                {sec.locked.map((l) => `${l.username} (${l.businessName ?? 'система'}, ${ROLE_LABELS[l.role] ?? l.role})`).join(', ')}
              </span>
            </Alert>
          )}

          <AlertsStatus />

          <Tabs value={tab} onValueChange={(v) => setParams(v === 'businesses' ? {} : { tab: v }, { replace: true })} className="flex flex-col gap-3">
            <TabsList aria-label="Разделы администрирования" className="min-[900px]:max-w-[640px]">
              <TabsTrigger value="businesses">Бизнесы{data.data ? ` · ${businesses.length}` : ''}</TabsTrigger>
              <TabsTrigger value="billing">Подписка</TabsTrigger>
              <TabsTrigger value="logins">Входы{sec ? ` · ${sec.totals.people}` : ''}</TabsTrigger>
              <TabsTrigger value="closed">Закрытые{sec ? ` · ${sec.closed.length}` : ''}</TabsTrigger>
            </TabsList>

            <TabsContent value="businesses">
              {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
              {data.loading && !data.data ? (
                <Skeleton lines={5} />
              ) : data.data ? (
                <PlatformBusinesses businesses={businesses} onCreate={() => setEdit('new')} onRename={setEdit} onCredentials={setCreds} onChanged={data.refresh} />
              ) : null}
            </TabsContent>

            <TabsContent value="billing">{tab === 'billing' && <PlatformBillingTab />}</TabsContent>

            <TabsContent value="logins">
              <p className="mb-3 text-[13px] text-muted-foreground">
                Кто может войти без пароля и с каких устройств. Одна строка — один сотрудник; нажмите, чтобы увидеть устройства. Данные клиентов и кассы сюда не попадают.
              </p>
              {security.error && <ErrorState message={security.error} onRetry={security.refresh} />}
              {security.loading && !sec ? <Skeleton lines={5} /> : sec ? <ActiveLogins view={sec} /> : null}
            </TabsContent>

            <TabsContent value="closed">
              <p className="mb-3 text-[13px] text-muted-foreground">Входы, закрытые за последние 7 дней: выход, смена пароля, смена бизнеса, блокировка.</p>
              {security.error && <ErrorState message={security.error} onRetry={security.refresh} />}
              {security.loading && !sec ? <Skeleton lines={5} /> : sec ? <ClosedLogins view={sec} /> : null}
            </TabsContent>
          </Tabs>
        </div>
      </main>
      {edit && (
        <BusinessSheet
          business={edit === 'new' ? null : edit}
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
      {creds && <CredentialsSheet c={creds} onClose={() => setCreds(null)} />}
      {account && (
        <Sheet title="Аккаунт" onClose={() => setAccount(false)}>
          <PlatformAccount />
        </Sheet>
      )}
    </div>
  );
}
