import { useEffect, useState } from 'react';
import { get, put } from '../../shared/api';
import { useHall } from '../../shared/hall';
import { Card, Note, Segmented, useAction, useToast } from '../../shared/ui';

/**
 * Снимок экрана компьютеров из кассы — включает администратор. По умолчанию выключено: это экран гостя.
 * Выключение доходит до компьютеров сразу — они перестают отвечать снимками, даже если их попросят.
 */
export function ScreenshotsCard() {
  const toast = useToast();
  const { refresh } = useHall();
  const { busy, run } = useAction();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    void get<{ enabled: boolean }>('/screenshots')
      .then((r) => setEnabled(r.enabled))
      .catch(() => setEnabled(null));
  }, []);

  const save = (value: boolean) =>
    run(async () => {
      setEnabled((await put<{ enabled: boolean }>('/screenshots', { enabled: value })).enabled);
      toast.ok(value ? 'Снимки экрана включены: в панели компьютера — «Экран»' : 'Снимки экрана выключены');
      await refresh();
    });

  if (enabled === null) return null;
  return (
    <Card title="Снимок экрана ПК" className="max-w-xl">
      <div className="space-y-3 p-4">
        <Segmented
          value={enabled ? 'on' : 'off'}
          onChange={(v) => void (busy ? undefined : save(v === 'on'))}
          options={[
            { value: 'off', label: 'Выключено' },
            { value: 'on', label: 'Включено' },
          ]}
        />
        {enabled ? (
          <Note tone="in">
            В панели компьютера — кнопка «Экран»: снимок того, что сейчас на нём. Смотреть могут администраторы и кассиры; кто и когда смотрел, видно в журнале
            кассы.
          </Note>
        ) : (
          <Note>Включите, чтобы видеть, что происходит на компьютере: завис ли он, что запущено, не мешает ли что-то гостю. Компьютеры без включения снимки не присылают.</Note>
        )}
      </div>
    </Card>
  );
}
