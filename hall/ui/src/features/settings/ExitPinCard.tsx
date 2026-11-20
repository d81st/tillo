import { useEffect, useState } from 'react';
import { get, put } from '../../shared/api';
import { Button, Card, Field, Input, Note, useAction, useToast } from '../../shared/ui';

/**
 * ПИН выхода из программы на игровых ПК. Без него выйти из блокировки может любой, кто знает сочетание клавиш.
 * На ПК уходит только проверочная запись — компьютер проверяет ПИН сам, даже без связи с кассой.
 */
export function ExitPinCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [set, setSet] = useState<boolean | null>(null);
  const [pin, setPin] = useState('');
  useEffect(() => {
    void get<{ set: boolean }>('/exit-pin')
      .then((r) => setSet(r.set))
      .catch(() => setSet(null));
  }, []);
  const ok = /^\d{6,8}$/.test(pin);

  const save = (value: string | null) =>
    run(async () => {
      const r = await put<{ set: boolean }>('/exit-pin', { pin: value });
      setSet(r.set);
      setPin('');
      toast.ok(value ? 'ПИН выхода сохранён — компьютеры на связи получили его сразу' : 'ПИН выхода убран');
    });

  if (set === null) return null;
  return (
    <Card title="Выход из программы на ПК" className="max-w-xl">
      <div className="space-y-3 p-4">
        {set ? (
          <Note tone="in">ПИН задан. На игровом ПК: Ctrl+Alt+Shift+Q → ПИН → программа закрывается. Работает и без связи с кассой.</Note>
        ) : (
          <Note tone="warn">ПИН не задан — выйти из блокировки может любой, кто знает сочетание клавиш. Задайте ПИН до того, как сядут гости.</Note>
        )}
        <Field label={set ? 'Новый ПИН' : 'ПИН выхода'} hint="6–8 цифр. Знают только администраторы. После 5 неверных подряд ПК ждёт минуту">
          <Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" type="password" autoComplete="new-password" placeholder="••••••" />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={!ok} busy={busy} onClick={() => void save(pin)}>
            {set ? 'Сменить ПИН' : 'Задать ПИН'}
          </Button>
          {set && (
            <Button variant="ghost" busy={busy} onClick={() => void save(null)}>
              Убрать ПИН
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
