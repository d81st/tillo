import { useState } from 'react';
import { put } from '../../shared/api';
import { useHall } from '../../shared/hall';
import { Button, Card, Field, Input, Note, Segmented, useAction, useToast } from '../../shared/ui';
import { PackagesTab } from './PackagesTab';
import { PcsTab } from './PcsTab';
import { StaffTab } from './StaffTab';
import { TariffsTab } from './TariffsTab';
import { useCashierAddress } from './useCashierAddress';

/** Настройки кассы — только администратору: компьютеры, цены, пакеты, сотрудники */

type Tab = 'pcs' | 'tariffs' | 'packages' | 'staff' | 'club';

export function SettingsPage() {
  const [tab, setTab] = useState<Tab>('pcs');
  return (
    <div className="space-y-4">
      <Segmented
        className="max-w-2xl overflow-x-auto"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'pcs' as Tab, label: 'Компьютеры' },
          { value: 'tariffs' as Tab, label: 'Тарифы' },
          { value: 'packages' as Tab, label: 'Пакеты' },
          { value: 'staff' as Tab, label: 'Сотрудники' },
          { value: 'club' as Tab, label: 'Клуб' },
        ]}
      />
      {tab === 'pcs' && <PcsTab />}
      {tab === 'tariffs' && <TariffsTab />}
      {tab === 'packages' && <PackagesTab />}
      {tab === 'staff' && <StaffTab />}
      {tab === 'club' && <ClubTab />}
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
