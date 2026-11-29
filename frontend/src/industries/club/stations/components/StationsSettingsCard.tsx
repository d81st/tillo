import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../../shared/auth';
import { errorMessage } from '../../../../shared/api';
import { Icon } from '../../../../shared/icons';
import { Field, NumberStepper, formStack, useToast } from '../../../../shared/ui';
import { intOf } from '../../../../shared/validate';
import { Card, CardTitle } from '@/components/ui/card';
import { saveBusinessPart, settingsApi, type BusinessSettings } from '../../../../core/settings';

/** Настройки клуба, карточка «Столы»: насколько раньше можно начать отсчёт, если кассир не включил время вовремя */
export default function StationsSettingsCard() {
  const { can } = useAuth();
  const toast = useToast();
  const editable = can('settings.manage');
  const [text, setText] = useState<string | null>(null);
  const [srvErr, setSrvErr] = useState<string>();
  const dirty = useRef(false);
  useEffect(() => {
    settingsApi.getBusiness<BusinessSettings>().then((d) => setText(String(d.lateStartMaxMin)), (e) => toast.error(errorMessage(e)));
  }, [toast]);
  const n = text === null ? null : intOf(text);
  const error = text !== null && (n === null || n < 0 || n > 120) ? 'От 0 до 120 минут' : undefined;
  useEffect(() => {
    if (!dirty.current || error || n === null || !editable) return;
    const t = setTimeout(async () => {
      try {
        await saveBusinessPart({ lateStartMaxMin: n });
        dirty.current = false;
        setSrvErr(undefined);
        toast.success('Настройки сохранены');
      } catch (e) {
        setSrvErr(errorMessage(e));
      }
    }, 900);
    return () => clearTimeout(t);
  }, [text, error, n, editable, toast]);
  if (text === null) return null;
  return (
    <Card asChild className={formStack}><section>
      <CardTitle>
        <Icon name="grid" size={20} /> Столы
      </CardTitle>
      <Field
        label="Старт с опозданием — не больше, мин"
        error={error ?? srvErr}
        hint={
          n === 0
            ? 'Выключено: время запускается только с текущего момента'
            : 'Если кассир не включил время вовремя, он может начать отсчёт раньше — не больше этого, с причиной. Всё видно в истории и журнале.'
        }
      >
        <NumberStepper value={text} min={0} max={120} step={5} suffix="мин" label="Старт с опозданием — не больше, мин" disabled={!editable} onChange={(v) => { dirty.current = true; setText(v); }} />
      </Field>
    </section></Card>
  );
}
