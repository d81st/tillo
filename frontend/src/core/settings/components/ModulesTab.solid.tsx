/** @jsxImportSource solid-js */
import { createEffect, createSignal, on, onCleanup, Show } from 'solid-js';
import { onLive } from '../../../solid/shared/live';
import type { ModuleKey } from '../../../shared/types';
import { useAuth } from '../../../solid/shared/auth';
import { useShell } from '../../../solid/shell';
import { useSummaryRefresh } from '../../../solid/shared/summary';
import { Button, useAction } from '../../../solid/shared/ui';
import ModulesPicker from './ModulesPicker.solid';
import * as settingsApi from '../settings.api';

const sameSet = (a: ModuleKey[], b: ModuleKey[]) => [...a].sort().join() === [...b].sort().join();

/**
 * Модули клуба (как ModulesTab.tsx): включить или выключить можно в любой момент, данные выключенного модуля сохраняются.
 * Модули поменяли в другом окне (вход перечитан) — список здесь обновится сам, если тут ничего не меняли.
 */
export default function ModulesTab() {
  const { user, can } = useAuth();
  const shell = useShell();
  const refreshSummary = useSummaryRefresh();
  const { run, pending } = useAction();
  const saved = () => user()?.modules ?? [];
  const [modules, setModules] = createSignal<ModuleKey[]>(saved());
  const editable = () => can('settings.manage');
  const changed = () => !sameSet(modules(), saved());
  // Модули поменяли в другом окне или другой сотрудник (тема settings) — перечитать вход: меню и список обновятся
  onCleanup(onLive(['settings'], () => void shell.reloadUser()));
  // Вход обновился — список следует за ним, пока здесь нет своих правок
  let base = saved();
  createEffect(
    on(saved, (next) => {
      if (sameSet(modules(), base)) setModules(next);
      base = next;
    }, { defer: true }),
  );
  return (
    <div class="flex flex-col gap-2.5">
      <ModulesPicker value={modules()} onChange={setModules} disabled={!editable()} industry={user()?.industry ?? 'game_club'} />
      <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <div class="text-muted-foreground flex-[1_1_320px] text-[13px]">
          Выключенный модуль пропадает из меню у всех сотрудников. Его данные остаются — после включения всё будет на месте.
        </div>
        {/* Кнопка — только когда что-то изменили */}
        <Show when={editable() && changed()}>
          <Button
            tone="primary"
            class="max-[600px]:w-full"
            loading={pending()}
            onClick={async () => {
              const r = await run(() => settingsApi.updateModules({ modules: modules() }), { success: 'Модули сохранены' });
              if (r) {
                await shell.reloadUser();
                void refreshSummary();
              }
            }}
          >
            Сохранить
          </Button>
        </Show>
      </div>
    </div>
  );
}
