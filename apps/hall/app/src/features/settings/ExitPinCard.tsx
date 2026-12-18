import { createSignal, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import { Button, Card, Field, Input, Note, useAction, useToast } from '../../shared/ui';

/**
 * ПИН выхода из программы на игровых ПК. Без него выйти из блокировки может любой, кто знает сочетание клавиш.
 * На ПК уходит только проверочная запись — компьютер проверяет ПИН сам, даже без связи с кассой.
 */
export function ExitPinCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [set, setSet] = createSignal<boolean | null>(null);
  const [pin, setPin] = createSignal('');
  onMount(() => void get<{ set: boolean }>('/exit-pin').then((r) => setSet(r.set)).catch(() => setSet(null)));
  const ok = () => /^\d{6,8}$/.test(pin());

  const save = (value: string | null) =>
    run(async () => {
      const r = await put<{ set: boolean }>('/exit-pin', { pin: value });
      setSet(r.set);
      setPin('');
      toast.ok(value ? 'ПИН выхода сохранён — компьютеры на связи получили его сразу' : 'ПИН выхода убран');
    });

  return (
    <Show when={set() !== null}>
      <Card title="Выход из программы на ПК" class="max-w-xl">
        <div class="space-y-3 p-4">
          <Show when={set()} fallback={<Note tone="warn">ПИН не задан — выйти из блокировки может любой, кто знает сочетание клавиш. Задайте ПИН до того, как сядут гости.</Note>}>
            <Note tone="in">ПИН задан. На игровом ПК: Ctrl+Alt+Shift+Q → ПИН → программа закрывается. Работает и без связи с кассой.</Note>
          </Show>
          <Field label={set() ? 'Новый ПИН' : 'ПИН выхода'} hint="6–8 цифр. Знают только администраторы. После 5 неверных подряд ПК ждёт минуту">
            <Input value={pin()} onValue={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" type="password" autocomplete="new-password" placeholder="••••••" />
          </Field>
          <div class="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!ok()} busy={busy()} onClick={() => void save(pin())}>
              {set() ? 'Сменить ПИН' : 'Задать ПИН'}
            </Button>
            <Show when={set()}>
              <Button variant="ghost" busy={busy()} onClick={() => void save(null)}>
                Убрать ПИН
              </Button>
            </Show>
          </div>
        </div>
      </Card>
    </Show>
  );
}
