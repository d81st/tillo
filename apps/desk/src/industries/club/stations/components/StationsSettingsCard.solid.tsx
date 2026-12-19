/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { intOf } from '../../../../shared/validate';
import { useAuth } from '../../../../solid/shared/auth';
import { createAutosaveForm } from '../../../../solid/shared/autosave';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../../solid/components/ui/parts.solid';
import { Field, NumberStepper, formStack, useToast } from '../../../../solid/shared/ui';
import { saveBusinessPart } from '../../../../core/settings/settings.part';
import * as settingsApi from '../../../../core/settings/settings.api';
import type { BusinessSettings } from '../../../../core/settings/settings.types';

const errorOf = (text: string) => {
  const n = intOf(text);
  return n === null || n < 0 || n > 120 ? 'От 0 до 120 минут' : undefined;
};

/**
 * Настройки клуба, карточка «Столы» (как StationsSettingsCard.tsx): насколько раньше можно начать отсчёт, если кассир
 * не включил время вовремя. Автосохранение; живые данные (тема settings).
 */
export default function StationsSettingsCard() {
  const { can } = useAuth();
  const toast = useToast();
  const editable = () => can('settings.manage');
  const a = createAutosaveForm<BusinessSettings, { text: string }>({
    fetch: () => settingsApi.getBusiness<BusinessSettings>(),
    topics: ['settings'],
    toForm: (d) => ({ text: String(d.lateStartMaxMin) }),
    ready: (f) => editable() && !errorOf(f.text),
    save: async (f) => {
      await saveBusinessPart({ lateStartMaxMin: intOf(f.text)! });
      toast.success('Настройки сохранены');
    },
  });
  return (
    <Show when={a.form()}>
      {(f) => (
        <Card as="section" class={formStack}>
          <CardTitle>
            <Icon name="grid" size={20} /> Столы
          </CardTitle>
          <Field
            label="Старт с опозданием — не больше, мин"
            error={errorOf(f().text) ?? a.error()?.message}
            hint={
              intOf(f().text) === 0
                ? 'Выключено: время запускается только с текущего момента'
                : 'Если кассир не включил время вовремя, он может начать отсчёт раньше — не больше этого, с причиной. Всё видно в истории и журнале.'
            }
          >
            <NumberStepper value={f().text} min={0} max={120} step={5} suffix="мин" label="Старт с опозданием — не больше, мин" disabled={!editable()} onChange={(v) => a.set({ text: v })} />
          </Field>
        </Card>
      )}
    </Show>
  );
}
