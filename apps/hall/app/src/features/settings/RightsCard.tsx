import { createSignal, For, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import type { Rights } from '../../shared/types';
import { Card, Note, useAction, useToast } from '../../shared/ui';

/** Что разрешено кассиру. Администратору разрешено всё. Каждое действие с деньгами и временем записывается в журнал. */
const ROWS: Array<{ key: keyof Rights; title: string; text: string }> = [
  { key: 'revenue', title: 'Видеть выручку', text: 'Деньги смены, сводки и сумма на балансах гостей. Без права кассир сдаёт смену «вслепую»: пересчитывает наличные, а расхождение видит только администратор.' },
  { key: 'payout', title: 'Выдавать остаток баланса деньгами', text: 'Гость забирает с баланса деньги: сумма уходит из кассы смены.' },
  { key: 'free', title: 'Дарить бесплатное время', text: 'Добавить минуты идущей сессии без оплаты (сбой, задержка). Причина обязательна.' },
  { key: 'fine', title: 'Штрафовать минутами', text: 'Убрать минуты у идущей сессии за нарушение правил; деньги не возвращаются. Причина обязательна.' },
  { key: 'credit', title: 'Давать гостю в долг (постоплата)', text: 'Только гостям, которым администратор открыл лимит долга, и в его пределах. Гость сам садится в долг и без кассира.' },
  { key: 'collect', title: 'Забирать наличные из кассы', text: 'Инкассация посреди смены: деньги передают владельцу или в банк. Кто, сколько и зачем — в журнале и в отчёте смены.' },
];

export function RightsCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [rights, setRights] = createSignal<Rights | null>(null);
  onMount(() => void get<Rights>('/rights').then(setRights).catch(() => setRights(null)));

  const toggle = (key: keyof Rights) =>
    run(async () => {
      setRights(await put<Rights>('/rights', { [key]: !rights()?.[key] }));
      toast.ok('Права сохранены');
    });

  return (
    <Show when={rights()}>
      {(r) => (
        <Card title="Права кассира" class="max-w-xl">
          <div class="space-y-3 p-4">
            <Note>Администратору можно всё. Изменение права действует у кассира при ближайшем обновлении экрана.</Note>
            <ul class="divide-y divide-border">
              <For each={ROWS}>
                {(row) => (
                  <li class="flex items-start gap-3 py-3">
                    <label class="flex min-h-10 flex-1 cursor-pointer items-start gap-3">
                      <input type="checkbox" class="mt-1 size-5 shrink-0 accent-[var(--accent)]" checked={r()[row.key]} disabled={busy()} onChange={() => void toggle(row.key)} />
                      <span>
                        <span class="block text-sm font-bold">{row.title}</span>
                        <span class="block text-[12px] text-muted">{row.text}</span>
                      </span>
                    </label>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Card>
      )}
    </Show>
  );
}
