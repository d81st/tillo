import { useEffect, useState } from 'react';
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
  const [net, setNet] = useState<NetworkView | null>(null);
  useEffect(() => {
    void get<NetworkView>('/network')
      .then(setNet)
      .catch(() => setNet(null));
  }, []);

  const setWifi = (wifiAllowed: boolean) =>
    run(async () => {
      setNet(await put<NetworkView>('/network', { wifiAllowed }));
      toast.ok(wifiAllowed ? 'Компьютерам разрешён Wi-Fi' : 'Компьютеры — только по кабелю');
    });

  if (!net) return null;
  const pcs = data?.pcs ?? [];
  const onWifi = pcs.filter((p) => p.online && p.net === 'wifi').map((p) => p.name);
  const refused = pcs.filter((p) => p.wifiRefused).map((p) => p.name);
  const cashierWifi = net.adapters.length > 0 && net.adapters.every((a) => a.wifi);

  return (
    <Card title="Сеть зала" className="max-w-xl">
      <div className="space-y-3 p-4">
        <div className="space-y-1.5">
          <div className="text-[13px] font-semibold text-muted">Как подключаются компьютеры зала</div>
          <Segmented
            value={net.wifiAllowed ? 'wifi' : 'cable'}
            onChange={(v) => void (busy ? undefined : setWifi(v === 'wifi'))}
            options={[
              { value: 'cable', label: 'Только по кабелю' },
              { value: 'wifi', label: 'Кабель и Wi-Fi' },
            ]}
          />
        </div>
        {net.wifiAllowed ? (
          <Note>Wi-Fi разрешён. Компьютеры по Wi-Fi отмечены на карте зала — связь у них может обрываться, надёжнее кабель.</Note>
        ) : (
          <Note tone="in">
            Компьютер, подключённый по Wi-Fi, касса не принимает: на его экране — «подключите сетевой кабель». Уже подключённые по Wi-Fi работают до переподключения.
          </Note>
        )}
        {refused.length > 0 && <Note tone="warn">Сейчас не приняты по Wi-Fi: {refused.join(', ')}. Подключите им кабель.</Note>}
        {onWifi.length > 0 && <Note>По Wi-Fi на связи: {onWifi.join(', ')}.</Note>}

        <div className="space-y-1 pt-1">
          <div className="text-[13px] font-semibold text-muted">Адрес кассы</div>
          {net.adapters.length === 0 ? (
            <Note tone="warn">Касса не в сети: у компьютера кассы нет адреса в локальной сети. Проверьте кабель к роутеру.</Note>
          ) : (
            net.adapters.map((a) => (
              <div key={a.address} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="num font-semibold">
                  {a.address}:{net.port}
                </span>
                <span className="text-muted">
                  {a.name}
                  {a.wifi ? ' · Wi-Fi' : ''}
                </span>
              </div>
            ))
          )}
        </div>
        {cashierWifi && <Note tone="warn">Сама касса подключена по Wi-Fi. Подключите её к роутеру кабелем: через неё идёт связь со всеми компьютерами зала.</Note>}
        <div className="space-y-1 pt-1">
          <div className="text-[13px] font-semibold text-muted">Защита связи</div>
          <Note tone="in">
            Связь кассы с компьютерами зала зашифрована: программа на ПК запоминает сертификат кассы при подключении кодом и больше не доверяет никому другому. С планшета или телефона экран кассы открывается по https://адрес:{net.port}; браузер один раз спросит про сертификат — сверьте отпечаток.
          </Note>
          <div className="num break-all text-[12px] text-muted">{net.certFingerprint}</div>
        </div>
        <Note>
          Закрепите этот адрес за кассой в роутере (раздел DHCP → «резервирование адреса»): так он не сменится после перезагрузки. Если всё же сменится, компьютеры зала найдут кассу сами.
        </Note>
      </div>
    </Card>
  );
}
