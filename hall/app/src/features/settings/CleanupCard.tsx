import { createSignal, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import { Card, Note, Segmented, useAction, useToast } from '../../shared/ui';

/**
 * Очистка после гостя на игровых ПК. Работает в учётной записи «Гость клуба», которую создаёт установщик программы ПК:
 * после каждой сессии стираются браузеры, загрузки и мессенджеры. Выход из игровых аккаунтов — по настройке:
 * клубы, у которых игры на аккаунтах клуба, его выключают.
 */
interface Cleanup {
  accounts: boolean;
  apps: boolean;
}

export function CleanupCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [cfg, setCfg] = createSignal<Cleanup | null>(null);
  onMount(() => void get<Cleanup>('/cleanup').then(setCfg).catch(() => setCfg(null)));

  const save = (patch: Partial<Cleanup>, done: string) =>
    run(async () => {
      setCfg(await put<Cleanup>('/cleanup', patch));
      toast.ok(done);
    });

  return (
    <Show when={cfg()}>
      {(c) => (
        <Card title="Очистка после гостя" class="max-w-xl">
          <div class="space-y-3 p-4">
            <Note>
              После каждой сессии компьютер стирает за гостем: браузеры (вход на сайты, пароли, история), загрузки и новые файлы на рабочем столе, Telegram,
              Discord и WhatsApp, корзину. Сохранения игр и «Документы» не трогаются. Стирание работает в учётной записи «Гость клуба» — её создаёт установщик
              программы ПК; закрытие игр — в любой.
            </Note>
            <div class="space-y-1.5">
              <div class="text-[13px] font-semibold text-muted">Игры и программы гостя</div>
              <Segmented
                value={c().apps ? 'close' : 'keep'}
                onChange={(v) => void (busy() ? undefined : save({ apps: v === 'close' }, v === 'close' ? 'После сессии игры и программы гостя закрываются' : 'Игры и программы после сессии остаются'))}
                options={[
                  { value: 'close', label: 'Закрывать после сессии' },
                  { value: 'keep', label: 'Не закрывать' },
                ]}
              />
              <div class="text-[12px] text-muted">
                {c().apps
                  ? 'Закрывается всё, что гость запустил за сессию: игры, лаунчеры, браузеры. Что работало до него (драйверы, Steam с автозапуском) — остаётся.'
                  : 'Игра предыдущего гостя останется открытой под экраном блокировки — следующий гость попадёт в неё.'}
              </div>
            </div>
            <div class="space-y-1.5">
              <div class="text-[13px] font-semibold text-muted">Игровые аккаунты (Steam, Epic, Battle.net, Riot, EA)</div>
              <Segmented
                value={c().accounts ? 'out' : 'keep'}
                onChange={(v) => void (busy() ? undefined : save({ accounts: v === 'out' }, v === 'out' ? 'После гостя — выход из игровых аккаунтов' : 'Игровые аккаунты после гостя остаются'))}
                options={[
                  { value: 'out', label: 'Выходить после гостя' },
                  { value: 'keep', label: 'Не выходить' },
                ]}
              />
            </div>
            <Show
              when={c().accounts}
              fallback={<Note tone="warn">Подходит, если игры куплены на аккаунтах клуба. Если гость войдёт в свой аккаунт, следующий гость попадёт в него — предупредите гостей.</Note>}
            >
              <Note tone="in">Гости входят в свои аккаунты — после сессии компьютер из них выходит, следующий гость чужой аккаунт не увидит.</Note>
            </Show>
          </div>
        </Card>
      )}
    </Show>
  );
}
