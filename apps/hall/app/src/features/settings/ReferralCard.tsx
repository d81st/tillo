import { createSignal, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import { moneyInput, sum, toInt } from '../../shared/format';
import type { ReferralRules } from '../../shared/types';
import { Button, Card, Field, MoneyInput, Note, useAction, useToast } from '../../shared/ui';

/**
 * Реферальная программа в один уровень: друг называет, кто его привёл (логин или телефон), и на его первое пополнение
 * от минимальной суммы бонус получают оба. Бонус — подаренное время: деньгами не выдаётся, в кассу смены не попадает.
 */
export function ReferralCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [saved, setSaved] = createSignal<ReferralRules | null>(null);
  const [inviter, setInviter] = createSignal('');
  const [friend, setFriend] = createSignal('');
  const [min, setMin] = createSignal('');

  const fill = (r: ReferralRules) => {
    setSaved(r);
    setInviter(r.inviterBonus ? moneyInput(String(r.inviterBonus)) : '');
    setFriend(r.friendBonus ? moneyInput(String(r.friendBonus)) : '');
    setMin(r.minTopup ? moneyInput(String(r.minTopup)) : '');
  };
  onMount(() => void get<ReferralRules>('/referral').then(fill).catch(() => setSaved(null)));

  const next = (): ReferralRules => ({ inviterBonus: toInt(inviter()), friendBonus: toInt(friend()), minTopup: toInt(min()) });
  const changed = () => JSON.stringify(next()) !== JSON.stringify(saved());
  const on = () => next().inviterBonus > 0 || next().friendBonus > 0;

  const save = () =>
    run(async () => {
      fill(await put<ReferralRules>('/referral', next()));
      toast.ok('Реферальная программа сохранена');
    });

  return (
    <Show when={saved()}>
      <Card title="Реферальная программа («приведи друга»)" class="max-w-xl">
        <div class="space-y-3 p-4">
          <Note>Друг при заведении аккаунта называет, кто его привёл. Когда он впервые пополнит баланс не меньше минимума, бонус получают оба — подаренное время. Один уровень: за друзей друзей ничего не начисляется.</Note>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Бонус пригласившему" hint="Пусто — не платим">
              <MoneyInput value={inviter()} onChange={setInviter} placeholder="0" />
            </Field>
            <Field label="Бонус другу" hint="Пусто — не платим">
              <MoneyInput value={friend()} onChange={setFriend} placeholder="0" />
            </Field>
            <Field label="Друг пополнил от" hint="Первое пополнение не меньше">
              <MoneyInput value={min()} onChange={setMin} placeholder="0" />
            </Field>
          </div>
          <Show when={on()} fallback={<Note>Программа выключена: бонусы не начисляются.</Note>}>
            <Note tone="in">
              Друг пополнил от {sum(next().minTopup)} — пригласивший получает {sum(next().inviterBonus)}, друг — {sum(next().friendBonus)} бонусом.
            </Note>
          </Show>
          <Button variant="primary" disabled={!changed()} busy={busy()} onClick={() => void save()}>
            Сохранить
          </Button>
        </div>
      </Card>
    </Show>
  );
}
