import { useEffect, useState } from 'react';
import { get, put } from '../../shared/api';
import { Card, Note, Segmented, useAction, useToast } from '../../shared/ui';

/**
 * Очистка после гостя на игровых ПК. Работает в учётной записи «Гость клуба», которую создаёт установщик программы ПК:
 * после каждой сессии стираются браузеры, загрузки и мессенджеры. Выход из игровых аккаунтов — по настройке:
 * клубы, у которых игры на аккаунтах клуба, его выключают.
 */
export function CleanupCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [accounts, setAccounts] = useState<boolean | null>(null);
  useEffect(() => {
    void get<{ accounts: boolean }>('/cleanup')
      .then((r) => setAccounts(r.accounts))
      .catch(() => setAccounts(null));
  }, []);

  const save = (value: boolean) =>
    run(async () => {
      setAccounts((await put<{ accounts: boolean }>('/cleanup', { accounts: value })).accounts);
      toast.ok(value ? 'После гостя — выход из игровых аккаунтов' : 'Игровые аккаунты после гостя остаются');
    });

  if (accounts === null) return null;
  return (
    <Card title="Очистка после гостя" className="max-w-xl">
      <div className="space-y-3 p-4">
        <Note>
          После каждой сессии компьютер стирает за гостем: браузеры (вход на сайты, пароли, история), загрузки и новые файлы на рабочем столе, Telegram,
          Discord и WhatsApp, корзину. Сохранения игр и «Документы» не трогаются. Работает в учётной записи «Гость клуба» — её создаёт установщик
          программы ПК.
        </Note>
        <div className="space-y-1.5">
          <div className="text-[13px] font-semibold text-muted">Игровые аккаунты (Steam, Epic, Battle.net, Riot, EA)</div>
          <Segmented
            value={accounts ? 'out' : 'keep'}
            onChange={(v) => void (busy ? undefined : save(v === 'out'))}
            options={[
              { value: 'out', label: 'Выходить после гостя' },
              { value: 'keep', label: 'Не выходить' },
            ]}
          />
        </div>
        {accounts ? (
          <Note tone="in">Гости входят в свои аккаунты — после сессии компьютер из них выходит, следующий гость чужой аккаунт не увидит.</Note>
        ) : (
          <Note tone="warn">
            Подходит, если игры куплены на аккаунтах клуба. Если гость войдёт в свой аккаунт, следующий гость попадёт в него — предупредите гостей.
          </Note>
        )}
      </div>
    </Card>
  );
}
