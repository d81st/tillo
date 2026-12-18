import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { api, get, post } from '../../shared/api';
import { dayClock } from '../../shared/format';
import { Button, Card, Field, Input, Note, useAction, useToast } from '../../shared/ui';

type Enroll = { code: string; until: number; zone: string; added: number } | null;

/**
 * Один код на весь зал: ставите программу на компьютеры по очереди и на каждом вводите один и тот же код — компьютер сам заводится
 * в кассе под именем из Windows. Удобно для установки с образа или на десятки ПК: не надо заводить каждый компьютер и брать для него код.
 */
export function EnrollCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [loaded, setLoaded] = createSignal(false);
  const [e, setE] = createSignal<Enroll>(null);
  const [zone, setZone] = createSignal('');

  const load = () =>
    get<{ enrollment: Enroll }>('/enroll')
      .then((r) => {
        setE(r.enrollment);
        setLoaded(true);
      })
      .catch(toast.error);
  onMount(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    onCleanup(() => clearInterval(t));
  });

  const start = () =>
    run(async () => {
      const r = await post<{ enrollment: Enroll }>('/enroll', { zone: zone() });
      setE(r.enrollment);
    });
  const stop = () =>
    run(async () => {
      await api('DELETE', '/enroll');
      setE(null);
      toast.ok('Общий код выключен');
    });

  return (
    <Show when={loaded()}>
      <Card title="Подключить много компьютеров одним кодом" class="max-w-xl">
        <div class="space-y-3 p-4">
          <Show
            when={e()}
            fallback={
              <>
                <Note>Код для всех компьютеров сразу — на один час. Для отдельного компьютера по-прежнему можно взять свой код в «Компьютерах».</Note>
                <Field label="Зона для новых компьютеров" hint="Можно оставить пустой — зону назначите позже">
                  <Input value={zone()} onValue={setZone} maxLength={40} />
                </Field>
                <Button variant="primary" busy={busy()} onClick={() => void start()}>
                  Получить общий код
                </Button>
              </>
            }
          >
            {(en) => (
              <>
                <div class="num rounded-[12px] border border-border px-4 py-3 text-center text-3xl font-bold tracking-[0.3em]">{en().code}</div>
                <Note tone="in">
                  Введите этот код на каждом компьютере при первом запуске программы. Действует до {dayClock(en().until)}; уже подключилось: {en().added}. {en().zone && `Новые компьютеры — в зоне «${en().zone}».`}
                </Note>
                <Note>Имя компьютера в кассе — как в Windows (его можно переименовать в «Компьютерах»). Лишнее подключить нельзя: число компьютеров ограничено лицензией. Закончили — выключите код.</Note>
                <Button variant="ghost" busy={busy()} onClick={() => void stop()}>
                  Выключить код
                </Button>
              </>
            )}
          </Show>
        </div>
      </Card>
    </Show>
  );
}
