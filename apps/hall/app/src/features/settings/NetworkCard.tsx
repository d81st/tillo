import { createSignal, For, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import { useHall } from '../../shared/hall';
import { Card, Note, Segmented, useAction, useToast } from '../../shared/ui';

/**
 * Сеть зала. Компьютеры — по кабелю: Wi-Fi в зале, полном телефонов, обрывается, и гость теряет связь с кассой.
 * По Wi-Fi касса компьютеры не принимает, пока администратор это не разрешит. Здесь же — адреса кассы,
 * подключена ли сама касса по Wi-Fi и как закрепить её адрес в роутере.
 */
interface NetworkView {
  port: number;
  addresses: string[];
  adapters: { name: string; address: string; wifi: boolean }[];
  wifiAllowed: boolean;
  certFingerprint: string;
}

export function NetworkCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const { data } = useHall();
  const [net, setNet] = createSignal<NetworkView | null>(null);
  onMount(() => void get<NetworkView>('/network').then(setNet).catch(() => setNet(null)));

  const setWifi = (wifiAllowed: boolean) =>
    run(async () => {
      setNet(await put<NetworkView>('/network', { wifiAllowed }));
      toast.ok(wifiAllowed ? 'Компьютерам разрешён Wi-Fi' : 'Компьютеры — только по кабелю');
    });

  const pcs = () => data()?.pcs ?? [];
  const onWifi = () => pcs().filter((p) => p.online && p.net === 'wifi').map((p) => p.name);
  const refused = () => pcs().filter((p) => p.wifiRefused).map((p) => p.name);

  return (
    <Show when={net()}>
      {(n) => {
        const cashierWifi = () => n().adapters.length > 0 && n().adapters.every((a) => a.wifi);
        return (
          <Card title="Сеть зала" class="max-w-xl">
            <div class="space-y-3 p-4">
              <div class="space-y-1.5">
                <div class="text-[13px] font-semibold text-muted">Как подключаются компьютеры зала</div>
                <Segmented
                  value={n().wifiAllowed ? 'wifi' : 'cable'}
                  onChange={(v) => void (busy() ? undefined : setWifi(v === 'wifi'))}
                  options={[
                    { value: 'cable', label: 'Только по кабелю' },
                    { value: 'wifi', label: 'Кабель и Wi-Fi' },
                  ]}
                />
              </div>
              <Show
                when={n().wifiAllowed}
                fallback={<Note tone="in">Компьютер, подключённый по Wi-Fi, касса не принимает: на его экране — «подключите сетевой кабель». Уже подключённые по Wi-Fi работают до переподключения.</Note>}
              >
                <Note>Wi-Fi разрешён. Компьютеры по Wi-Fi отмечены на карте зала — связь у них может обрываться, надёжнее кабель.</Note>
              </Show>
              <Show when={refused().length > 0}>
                <Note tone="warn">Сейчас не приняты по Wi-Fi: {refused().join(', ')}. Подключите им кабель.</Note>
              </Show>
              <Show when={onWifi().length > 0}>
                <Note>По Wi-Fi на связи: {onWifi().join(', ')}.</Note>
              </Show>

              <div class="space-y-1 pt-1">
                <div class="text-[13px] font-semibold text-muted">Адрес кассы</div>
                <Show when={n().adapters.length > 0} fallback={<Note tone="warn">Касса не в сети: у компьютера кассы нет адреса в локальной сети. Проверьте кабель к роутеру.</Note>}>
                  <For each={n().adapters}>
                    {(a) => (
                      <div class="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span class="num font-semibold">
                          {a.address}:{n().port}
                        </span>
                        <span class="text-muted">
                          {a.name}
                          {a.wifi ? ' · Wi-Fi' : ''}
                        </span>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
              <Show when={cashierWifi()}>
                <Note tone="warn">Сама касса подключена по Wi-Fi. Подключите её к роутеру кабелем: через неё идёт связь со всеми компьютерами зала.</Note>
              </Show>
              <div class="space-y-1 pt-1">
                <div class="text-[13px] font-semibold text-muted">Защита связи</div>
                <Note tone="in">
                  Связь кассы с компьютерами зала зашифрована: программа на ПК запоминает сертификат кассы при подключении кодом и больше не доверяет никому другому. С планшета или телефона экран кассы открывается по https://адрес:{n().port}; браузер один раз спросит про сертификат — сверьте отпечаток.
                </Note>
                <div class="num break-all text-[12px] text-muted">{n().certFingerprint}</div>
              </div>
              <Note>Закрепите этот адрес за кассой в роутере (раздел DHCP → «резервирование адреса»): так он не сменится после перезагрузки. Если всё же сменится, компьютеры зала найдут кассу сами.</Note>
            </div>
          </Card>
        );
      }}
    </Show>
  );
}
