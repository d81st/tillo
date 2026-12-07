import { useState } from 'react';
import { put } from '../../shared/api';
import { useHall } from '../../shared/hall';
import { Button, Card, Field, Input, Note, Segmented, useAction, useToast } from '../../shared/ui';
import { BackupsCard } from './BackupsCard';
import { CloudTab } from './CloudTab';
import { CleanupCard } from './CleanupCard';
import { ExitPinCard } from './ExitPinCard';
import { GuestRulesCard } from './GuestRulesCard';
import { DiscountCard } from './DiscountCard';
import { ReferralCard } from './ReferralCard';
import { RightsCard } from './RightsCard';
import { ScreenshotsCard } from './ScreenshotsCard';
import { NetworkCard } from './NetworkCard';
import { GamesTab } from './GamesTab';
import { PackagesTab } from './PackagesTab';
import { PcsTab } from './PcsTab';
import { StaffTab } from './StaffTab';
import { TariffsTab } from './TariffsTab';
import { UpdatesCard } from './UpdatesCard';
import { EnrollCard } from './EnrollCard';
import { useCashierAddress } from './useCashierAddress';

/** Настройки кассы — только администратору: компьютеры, цены, пакеты, сотрудники */

export type SettingsTab = 'pcs' | 'tariffs' | 'packages' | 'games' | 'staff' | 'cloud' | 'club';
type Tab = SettingsTab;

export function SettingsPage({ initial = 'pcs' }: { initial?: SettingsTab }) {
  const [tab, setTab] = useState<Tab>(initial);
  return (
    <div className="space-y-4">
      <Segmented
        className="max-w-3xl"
        scroll
        value={tab}
        onChange={setTab}
        options={[
          { value: 'pcs' as Tab, label: 'Компьютеры' },
          { value: 'tariffs' as Tab, label: 'Тарифы' },
          { value: 'packages' as Tab, label: 'Пакеты' },
          { value: 'games' as Tab, label: 'Игры' },
          { value: 'staff' as Tab, label: 'Сотрудники' },
          { value: 'cloud' as Tab, label: 'Сайт Tillo' },
          { value: 'club' as Tab, label: 'Клуб' },
        ]}
      />
      {tab === 'pcs' && <PcsTab />}
      {tab === 'tariffs' && <TariffsTab />}
      {tab === 'packages' && <PackagesTab />}
      {tab === 'games' && <GamesTab />}
      {tab === 'staff' && <StaffTab />}
      {tab === 'cloud' && <CloudTab />}
      {tab === 'club' && (
        <>
          <ClubTab />
          <NetworkCard />
          <ExitPinCard />
          <CleanupCard />
          <RightsCard />
          <DiscountCard />
          <ReferralCard />
          <GuestRulesCard />
          <ScreenshotsCard />
          <EnrollCard />
          <UpdatesCard />
          <BackupsCard />
        </>
      )}
    </div>
  );
}

function ClubTab() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [name, setName] = useState(data?.club ?? '');
  const address = useCashierAddress();

  const save = () =>
    run(async () => {
      await put('/club', { clubName: name });
      toast.ok('Название сохранено');
      await refresh();
    });

  return (
    <Card title="Клуб" className="max-w-xl">
      <div className="space-y-4 p-4">
        <Field label="Название клуба" hint="Показывается в кассе и на экранах компьютеров зала">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
        <Button variant="primary" disabled={!name.trim() || name.trim() === data?.club} busy={busy} onClick={() => void save()}>
          Сохранить
        </Button>
        <Note>
          Адрес кассы для программы на компьютерах зала: <span className="num font-semibold text-foreground">{address}</span>. Экран кассы можно открыть с любого устройства в сети клуба по этому же адресу — вход только по логину сотрудника.
        </Note>
      </div>
    </Card>
  );
}
