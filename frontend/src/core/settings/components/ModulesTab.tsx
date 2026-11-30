import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { useSummary } from '../../../shared/summary';
import { Button, useAction } from '../../../shared/ui';
import type { ModuleKey } from '../../../shared/types';
import ModulesPicker from './ModulesPicker';
import * as settingsApi from '../settings.api';

/** Модули клуба: включить или выключить можно в любой момент, данные выключенного модуля сохраняются */
export default function ModulesTab() {
  const { user, can, reloadUser } = useAuth();
  const { refresh } = useSummary();
  const { run, pending } = useAction();
  const [modules, setModules] = useState<ModuleKey[]>(user?.modules ?? []);
  const editable = can('settings.manage');
  const changed = [...modules].sort().join() !== [...(user?.modules ?? [])].sort().join();
  return (
    <div className="flex flex-col gap-2.5">
      <ModulesPicker value={modules} onChange={setModules} disabled={!editable} industry={user?.industry ?? 'game_club'} />
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
      <div className="text-muted-foreground flex-[1_1_320px] text-[13px]">
        Выключенный модуль пропадает из меню у всех сотрудников. Его данные остаются — после включения всё будет на месте.
      </div>
      {/* Кнопка — только когда что-то изменили */}
      {editable && changed && (
        <Button
          tone="primary"
          className="max-[600px]:w-full"
          loading={pending}
          onClick={async () => {
            const r = await run(() => settingsApi.updateModules({ modules }), { success: 'Модули сохранены' });
            if (r) {
              await reloadUser();
              refresh();
            }
          }}
        >
          Сохранить
        </Button>
      )}
      </div>
    </div>
  );
}
