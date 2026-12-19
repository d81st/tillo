/** @jsxImportSource solid-js */
import { createSignal, For, onMount, Show } from 'solid-js';
import { Button, Field, MoneyInput, Sheet, SheetActions, useAction } from '../../../solid/shared/ui';
import type { CreditView } from '../pchall.types';
import * as pchallApi from '../pchall.api';

/**
 * Постоплата в ПК-зале по уровню доверия клиента (как CreditSheet.tsx): сколько в долг можно давать на каждом уровне.
 * Лимиты загружаются один раз при открытии — это форма, живые перемены её не перезаписывают.
 */
export default function CreditSheet(props: { onClose: () => void }) {
  const { run, pending } = useAction();
  const [view, setView] = createSignal<CreditView | null>(null);
  const [limits, setLimits] = createSignal<Record<string, number>>({});
  const [error, setError] = createSignal<string | null>(null);

  onMount(() => {
    void run(() => pchallApi.credit<CreditView>()).then((v) => {
      if (!v) return;
      setView(v);
      setLimits(Object.fromEntries(v.levels.map((l) => [l.name, l.limit])));
    });
  });

  const save = async () => {
    const v = view();
    if (!v) return;
    const body = { limits: v.levels.map((l) => ({ level: l.name, limit: limits()[l.name] ?? 0 })) };
    const r = await run(() => pchallApi.saveCredit<CreditView>(body), {
      success: 'Лимиты сохранены — касса зала получит их в течение нескольких минут',
      onError: (e) => {
        setError(e instanceof Error ? e.message : 'Не сохранилось');
      },
    });
    if (r) props.onClose();
  };

  return (
    <Sheet
      title="Постоплата по уровням доверия"
      onClose={props.onClose}
      locked={pending()}
      footer={
        <div class="flex w-full flex-col gap-2">
          <Show when={error()}>
            <div class="text-[13px] text-money-out" role="alert">
              {error()}
            </div>
          </Show>
          <SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={save} loading={pending()} />
        </div>
      }
    >
      <Show when={view()} fallback={<div class="text-muted-foreground">Загрузка…</div>}>
        {(v) => (
          <div class="flex flex-col gap-3">
            <div class="text-[13px] text-muted-foreground">
              Гость ПК-зала, чей телефон совпал с клиентом сайта, может сесть играть в долг: до лимита его уровня. Касса зала даёт недостающее на баланс, после игры неиспользованное возвращается и гасит
              долг, остальное гасится из следующего пополнения. Клиентам «под наблюдением» и в «стоп-листе» долг не даётся.
            </div>
            <Show when={!v().trustOn}>
              <div class="rounded-md border border-warning/40 bg-warning/10 p-3 text-[13px]" role="status">
                Программа баллов доверия выключена: лимиты ниже заданы, но не действуют. Включите её в Настройки → «Клуб» → «Баллы доверия».
              </div>
            </Show>
            <Show when={!v().configured}>
              <Button tone="secondary" icon="check" class="self-start" onClick={() => setLimits(Object.fromEntries(v().levels.map((l) => [l.name, l.suggested])))}>
                Подставить рекомендуемые лимиты
              </Button>
            </Show>
            <For each={v().levels}>
              {(l) => (
                <Field label={`${l.name} · от ${l.min} баллов`} hint={l.suggested > 0 ? `Рекомендуем ${l.suggested.toLocaleString('ru-RU')} сум` : 'Долг не даём'}>
                  <MoneyInput value={limits()[l.name] ?? 0} onChange={(x) => setLimits((cur) => ({ ...cur, [l.name]: x ?? 0 }))} />
                </Field>
              )}
            </For>
            <div class="text-[12.5px] text-muted-foreground">0 — на этом уровне долг не даётся. Лимит, который администратор назначил гостю в кассе вручную, важнее лимита уровня.</div>
          </div>
        )}
      </Show>
    </Sheet>
  );
}
