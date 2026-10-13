import { useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { useSummary } from '../../shared/summary';
import { Button, useAction } from '../../shared/ui';
import type { ModuleKey } from '../../shared/types';
import ModulesPicker from '../../components/ModulesPicker';

/** Модули клуба: включить или выключить можно в любой момент, данные выключенного модуля сохраняются */
export default function ModulesTab() {
  const { user, can, reloadUser } = useAuth();
  const { refresh } = useSummary();
  const { run, pending } = useAction();
  const [modules, setModules] = useState<ModuleKey[]>(user?.modules ?? []);
  const editable = can('settings.manage');
  const changed = [...modules].sort().join() !== [...(user?.modules ?? [])].sort().join();
  return (
    <div className="stack">
      <ModulesPicker value={modules} onChange={setModules} disabled={!editable} />
      <div className="set-actions">
      <div className="muted" style={{ fontSize: 13 }}>
        Выключенный модуль пропадает из меню у всех сотрудников. Его данные остаются — после включения всё будет на месте.
      </div>
      {editable && (
        <Button
          tone="primary"
          loading={pending}
          disabled={!changed}
          onClick={async () => {
            const r = await run(() => api('/api/settings/modules', { method: 'PUT', body: { modules } }), { success: 'Модули сохранены' });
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
