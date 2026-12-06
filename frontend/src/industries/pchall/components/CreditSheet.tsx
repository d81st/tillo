import { useEffect, useState } from 'react';
import { Button, Field, MoneyInput, Sheet, SheetActions, useAction } from '../../../shared/ui';
import type { CreditView } from '../pchall.types';
import * as pchallApi from '../pchall.api';

/**
 * Постоплата в ПК-зале («играет, платит в конце») по уровню доверия клиента. Гость зала связан с клиентом по телефону;
 * уровень клиента даёт программа баллов доверия. Здесь владелец задаёт, сколько в долг можно давать на каждом уровне.
 */
export default function CreditSheet({ onClose }: { onClose: () => void }) {
  const { run, pending } = useAction();
  const [view, setView] = useState<CreditView | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void run(() => pchallApi.credit<CreditView>()).then((v) => {
      if (!v) return;
      setView(v);
      setLimits(Object.fromEntries(v.levels.map((l) => [l.name, l.limit])));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- загрузка один раз при открытии
  }, []);

  const save = async () => {
    if (!view) return;
    const body = { limits: view.levels.map((l) => ({ level: l.name, limit: limits[l.name] ?? 0 })) };
    const r = await run(() => pchallApi.saveCredit<CreditView>(body), { success: 'Лимиты сохранены — касса зала получит их в течение нескольких минут', onError: (e) => setError(e instanceof Error ? e.message : 'Не сохранилось') });
    if (r) onClose();
  };

  return (
    <Sheet
      title="Постоплата по уровням доверия"
      onClose={onClose}
      locked={pending}
      footer={
        <div className="flex w-full flex-col gap-2">
          {error && <div className="text-[13px] text-money-out" role="alert">{error}</div>}
          <SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} />
        </div>
      }
    >
      {!view ? (
        <div className="text-muted-foreground">Загрузка…</div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="text-[13px] text-muted-foreground">
            Гость ПК-зала, чей телефон совпал с клиентом сайта, может сесть играть в долг: до лимита его уровня. Касса зала даёт недостающее на баланс,
            после игры неиспользованное возвращается и гасит долг, остальное гасится из следующего пополнения. Клиентам «под наблюдением» и в «стоп-листе» долг не даётся.
          </div>
          {!view.trustOn && (
            <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-[13px]" role="status">
              Программа баллов доверия выключена: лимиты ниже заданы, но не действуют. Включите её в Настройки → «Клуб» → «Баллы доверия».
            </div>
          )}
          {!view.configured && (
            <Button
              tone="secondary"
              icon="check"
              className="self-start"
              onClick={() => setLimits(Object.fromEntries(view.levels.map((l) => [l.name, l.suggested])))}
            >
              Подставить рекомендуемые лимиты
            </Button>
          )}
          {view.levels.map((l) => (
            <Field key={l.name} label={`${l.name} · от ${l.min} баллов`} hint={l.suggested > 0 ? `Рекомендуем ${l.suggested.toLocaleString('ru-RU')} сум` : 'Долг не даём'}>
              <MoneyInput value={limits[l.name] ?? 0} onChange={(v) => setLimits((cur) => ({ ...cur, [l.name]: v ?? 0 }))} />
            </Field>
          ))}
          <div className="text-[12.5px] text-muted-foreground">0 — на этом уровне долг не даётся. Лимит, который администратор назначил гостю в кассе вручную, важнее лимита уровня.</div>
        </div>
      )}
    </Sheet>
  );
}
