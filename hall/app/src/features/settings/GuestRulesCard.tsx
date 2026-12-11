import { createSignal, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import { moneyInput, toInt } from '../../shared/format';
import type { GuestRules } from '../../shared/types';
import { Button, Card, Field, Input, MoneyInput, Note, useAction, useToast } from '../../shared/ui';

/**
 * Правила гостевых аккаунтов и экрана входа: минимальное пополнение, подтверждение крупной суммы,
 * срок действия аккаунта, автоочистка экрана входа, гашение монитора и текст «Правил клуба» с согласием гостя.
 */
export function GuestRulesCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [saved, setSaved] = createSignal<GuestRules | null>(null);
  const [minTopup, setMinTopup] = createSignal('');
  const [confirmTopup, setConfirmTopup] = createSignal('');
  const [expireDays, setExpireDays] = createSignal('');
  const [idle, setIdle] = createSignal('');
  const [monitor, setMonitor] = createSignal('');
  const [rules, setRules] = createSignal('');

  const fill = (r: GuestRules) => {
    setSaved(r);
    setMinTopup(r.minTopup ? moneyInput(String(r.minTopup)) : '');
    setConfirmTopup(r.confirmTopup ? moneyInput(String(r.confirmTopup)) : '');
    setExpireDays(r.expireDays ? String(r.expireDays) : '');
    setIdle(String(r.loginIdleSec));
    setMonitor(r.monitorOffMin ? String(r.monitorOffMin) : '');
    setRules(r.rulesText);
  };
  onMount(() => void get<GuestRules>('/guest-rules').then(fill).catch(() => setSaved(null)));

  const next = (): GuestRules => ({
    minTopup: toInt(minTopup()),
    confirmTopup: toInt(confirmTopup()),
    expireDays: toInt(expireDays()),
    loginIdleSec: toInt(idle()),
    monitorOffMin: toInt(monitor()),
    rulesText: rules(),
  });
  const ok = () => {
    const n = next();
    return (n.confirmTopup === 0 || n.confirmTopup >= n.minTopup) && n.loginIdleSec <= 3600 && n.monitorOffMin <= 720 && n.expireDays <= 3650 && n.rulesText.length <= 4000;
  };
  const changed = () => JSON.stringify(next()) !== JSON.stringify(saved());

  const save = () =>
    run(async () => {
      fill(await put<GuestRules>('/guest-rules', next()));
      toast.ok('Правила сохранены — компьютеры на связи получили их сразу');
    });

  return (
    <Show when={saved()}>
      <Card title="Правила гостей и экрана входа" class="max-w-xl">
        <div class="space-y-3 p-4">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Минимальное пополнение" hint="Пусто — без минимума. Действует на кассе и при онлайн-пополнении">
              <MoneyInput value={minTopup()} onChange={setMinTopup} placeholder="0" />
            </Field>
            <Field label="Подтверждать крупную сумму от" hint="Кассир подтверждает отдельно — от лишнего нуля. Пусто — не спрашивать">
              <MoneyInput value={confirmTopup()} onChange={setConfirmTopup} placeholder="0" />
            </Field>
            <Field label="Срок действия аккаунта, дней" hint="Без игры и пополнений дольше — вход закрыт, деньги целы. Пусто — без срока">
              <Input inputMode="numeric" class="num" value={expireDays()} onValue={(v) => setExpireDays(v.replace(/\D/g, '').slice(0, 4))} placeholder="без срока" />
            </Field>
            <Field label="Очищать экран входа через, секунд" hint="Если гость ничего не делает: поля логина и ПИН стираются. 0 — не очищать">
              <Input inputMode="numeric" class="num" value={idle()} onValue={(v) => setIdle(v.replace(/\D/g, '').slice(0, 4))} placeholder="60" />
            </Field>
            <Field label="Гасить монитор свободного ПК через, минут" hint="Экономия электричества ночью; монитор включается от мыши или клавиши. Пусто — не гасить">
              <Input inputMode="numeric" class="num" value={monitor()} onValue={(v) => setMonitor(v.replace(/\D/g, '').slice(0, 3))} placeholder="не гасить" />
            </Field>
          </div>
          <Field label="Правила клуба" hint="Гость читает их и нажимает «Согласен» при первом входе со своим аккаунтом; сменили текст — соглашается заново. Пусто — экран правил не показывается">
            <textarea
              value={rules()}
              onInput={(e) => setRules(e.currentTarget.value)}
              rows={7}
              maxLength={4000}
              placeholder={'1. Не курить в зале.\n2. Не повреждать технику — виновный возмещает ущерб.\n3. Администратор вправе остановить игру при нарушении правил.'}
              class="w-full rounded-[10px] border border-border bg-surface-2 px-3 py-2 text-[14px] outline-none placeholder:text-faint focus:border-accent"
            />
          </Field>
          <Show when={next().confirmTopup > 0 && next().confirmTopup < next().minTopup}>
            <Note tone="warn">Сумма для подтверждения не может быть меньше минимального пополнения.</Note>
          </Show>
          <Button variant="primary" disabled={!ok() || !changed()} busy={busy()} onClick={() => void save()}>
            Сохранить
          </Button>
        </div>
      </Card>
    </Show>
  );
}
