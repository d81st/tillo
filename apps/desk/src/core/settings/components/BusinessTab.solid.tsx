import { createEffect, on, Show } from 'solid-js';
import { maskPhone, phoneIsValid } from '../../../shared/format';
import { intOf } from '../../../shared/validate';
import { screens } from '../../../shared/screens';
import type { ModuleKey } from '../../../shared/types';
import { badgeVariants } from '@/components/ui/classes';
import { useAuth } from '../../../solid/shared/auth';
import { createAutosaveForm } from '../../../solid/shared/autosave';
import { useSummaryRefresh } from '../../../solid/shared/summary';
import { Icon } from '../../../solid/shared/icons.solid';
import TimePicker from '../../../solid/shared/TimePicker.solid';
import { Card, CardTitle, Input, Textarea } from '../../../solid/components/ui/parts.solid';
import { Field, MoneyInput, NumberStepper, Segmented, Skeleton, Switch, formRow, formStack, useAction, useConfirm, useToast } from '../../../solid/shared/ui';
import LoyaltySettingsCard from '../../loyalty/components/LoyaltySettingsCard.solid';
import TrustSettingsCard from '../../trust/components/TrustSettingsCard.solid';
import NumberingSettingsCard from '../../numbering/components/NumberingSettingsCard.solid';
import DocumentTemplatesCard from '../../documents/components/DocumentTemplatesCard.solid';
import TelegramBotCard from './TelegramBotCard.solid';
import type { BusinessSettings } from '../settings.types';
import { rpc } from '@/shared/rpc';

/** Чек-лист набирается по пункту на строку */
const linesOf = (t: string) =>
  t
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
const checklistError = (t: string) => {
  const items = linesOf(t);
  if (items.length > 20) return 'Не больше 20 пунктов';
  if (items.some((i) => i.length > 80)) return 'Каждый пункт — до 80 символов';
  return undefined;
};

/** Форма: настройки и то, что набирается текстом (срок, причины, чек-листы) — поле можно очистить и ввести заново */
interface Form {
  s: BusinessSettings;
  termText: string;
  reasonsText: string;
  clOpen: string;
  clClose: string;
}

/** Проверки настроек клуба: пока есть ошибка, автосохранение ждёт, а у поля видно, что не так */
function businessErrors(f: Form, withDebts: boolean, withShifts: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  const s = f.s;
  if (withShifts) {
    const o = checklistError(f.clOpen);
    const c = checklistError(f.clClose);
    if (o) e.checklistOpen = o;
    if (c) e.checklistClose = c;
  }
  if (!s.name.trim()) e.name = 'Укажите название';
  if (!phoneIsValid(s.phone)) e.phone = 'Телефон — в формате +998 XX XXX XX XX';
  // Модуль «Долги» выключен — его поля скрыты и не проверяются
  if (withDebts) {
    const term = intOf(f.termText);
    if (term === null || term < 1 || term > 365) e.debtTermDays = 'Срок — целое число от 1 до 365 дней';
    if (s.creditLimitReliable < s.creditLimitNormal) e.creditLimitReliable = 'Лимит «Надёжного» не может быть меньше «Обычного»';
    const reasons = f.reasonsText
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
    if (reasons.length > 12) e.debtReasons = 'Не больше 12 причин';
    else if (reasons.some((r) => r.length > 40)) e.debtReasons = 'Каждая причина — до 40 символов';
  }
  return e;
}

/**
 * Вкладка «Клуб» (как BusinessTab.tsx): профиль клуба (название и телефон — в шапку и печать, часы — для ночного тарифа),
 * долги, чек-листы смены и карточки бонусов, доверия, нумерации и шаблонов. Автосохранение.
 * Живые данные (тема settings): настройки, изменённые в другом окне или другим сотрудником, появляются сами — пока здесь
 * нет несохранённых правок.
 */
function BusinessCards() {
  const { user, can, hasModule, reloadUser } = useAuth();
  const works = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const refreshSummary = useSummaryRefresh();
  const editable = () => can('settings.manage');
  // Часы работы нужны модулю (клуб: ночные тарифы) — его подсказка под полями
  const workHours = () => screens().find((x) => x.workHours && hasModule(x.module as ModuleKey))?.workHours ?? null;
  const withDebts = () => hasModule('debts');
  const withShifts = () => hasModule('shifts');
  const errorsOf = (f: Form) => businessErrors(f, withDebts(), withShifts());

  const a = createAutosaveForm<BusinessSettings, Form>({
    fetch: () => rpc.settings.business(),
    topics: ['settings'],
    toForm: (d) => ({
      s: { ...d, phone: d.phone ? maskPhone(d.phone) : '' },
      termText: String(d.debtTermDays),
      reasonsText: d.debtReasons.join(', '),
      clOpen: d.checklistOpen.join('\n'),
      clClose: d.checklistClose.join('\n'),
    }),
    ready: (f) => editable() && Object.keys(errorsOf(f)).length === 0,
    save: async (f) => {
      const s = f.s;
      await rpc.settings.saveBusiness({
        name: s.name.trim(),
        phone: s.phone,
        address: s.address,
        openTime: s.openTime,
        closeTime: s.closeTime,
        separateWarehouse: s.separateWarehouse,
        idleLogoutMin: s.idleLogoutMin ?? 0,
        ...(withDebts()
          ? {
              creditLimitNormal: s.creditLimitNormal,
              creditLimitReliable: s.creditLimitReliable,
              debtTermDays: s.debtTermDays,
              debtReasons: s.debtReasons.map((r) => r.trim()).filter(Boolean),
            }
          : {}),
        ...(withShifts() ? { checklistOpen: linesOf(f.clOpen), checklistClose: linesOf(f.clClose) } : {}),
      });
      toast.success('Настройки сохранены');
      void refreshSummary();
    },
  });
  createEffect(on(a.q.error, (e) => e && !a.q.data() && toast.error(e)));

  const setS = (p: Partial<BusinessSettings>) => a.set({ s: { ...a.form()!.s, ...p } });
  const local = () => (a.form() ? errorsOf(a.form()!) : {});
  const fieldErr = (f: string) => local()[f] ?? (a.error()?.field === f ? a.error()!.message : undefined);
  const badge = () =>
    !editable()
      ? 'только просмотр'
      : Object.keys(local()).length
        ? 'не сохранено — исправьте поля'
        : a.status() === 'saving'
          ? 'сохранение…'
          : a.status() === 'saved'
            ? 'сохранено'
            : a.status() === 'error'
              ? 'ошибка'
              : 'автосохранение';

  return (
    <Show when={a.form()} fallback={<Skeleton card lines={6} />}>
      {(f) => {
        const s = () => f().s;
        const overnight = () => s().closeTime <= s().openTime;
        return (
          <>
            <Card as="section" class={formStack}>
              <CardTitle>
                <Icon name="settings" size={20} /> Бизнес
                <span data-slot="badge" class={badgeVariants()} style={{ 'margin-left': 'auto' }}>
                  {badge()}
                </span>
              </CardTitle>
              <Field label="Название *" error={fieldErr('name')}>
                <Input type="text" value={s().name} maxLength={60} disabled={!editable()} onInput={(e) => setS({ name: e.currentTarget.value })} />
              </Field>
              <Field label="Телефон" error={fieldErr('phone')}>
                <Input
                  type="tel"
                  inputMode="tel"
                  placeholder="+998 XX XXX XX XX"
                  value={s().phone}
                  disabled={!editable()}
                  onInput={(e) => {
                    const v = maskPhone(e.currentTarget.value);
                    e.currentTarget.value = v;
                    setS({ phone: v });
                  }}
                />
              </Field>
              <Field label="Адрес">
                <Input type="text" value={s().address} maxLength={200} disabled={!editable()} onInput={(e) => setS({ address: e.currentTarget.value })} />
              </Field>
              <Show when={workHours()}>
                <div class={formRow}>
                  <Field label="Начало работы">
                    <TimePicker value={s().openTime} disabled={!editable()} onChange={(v) => setS({ openTime: v })} />
                  </Field>
                  <Field label="Конец работы" hint={overnight() ? 'через полночь' : undefined}>
                    <TimePicker value={s().closeTime} disabled={!editable()} onChange={(v) => setS({ closeTime: v })} />
                  </Field>
                </div>
                <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                  {workHours()} Часовой пояс: {s().timezone ?? 'Asia/Tashkent'}.
                </div>
              </Show>
              {/* Обычно кассу ведут администратор и кассиры, а владелец проверяет. Одиночке второй вход только мешает */}
              <Show when={user()?.role === 'owner'}>
                <Switch
                  checked={!!user()?.ownerWorks}
                  disabled={works.pending()}
                  onChange={async (on) => {
                    const r = await works.run(() => rpc.settings.ownerWorks({ on }), { success: on ? 'Теперь вы можете открыть смену и продавать' : 'Кассу ведут сотрудники' });
                    if (r) await reloadUser();
                  }}
                  label="Я сам работаю за кассой"
                  description="Открывать смену, продавать и принимать оплату под своим входом. Для тех, кто работает один: свою смену и погашения долгов вы тогда принимаете сами. Есть кассир — лучше не включать: по журналу видно, кто взял деньги"
                />
              </Show>
              <Show when={hasModule('bar')}>
                <Switch
                  checked={s().separateWarehouse}
                  disabled={!editable()}
                  onChange={async (v) => {
                    // Выключение переносит всё со склада на бар — спрашиваем
                    if (!v && !(await confirm({ title: 'Выключить отдельный склад?', message: 'Всё, что сейчас на складе, перейдёт к продаже. Дальше будет один общий остаток.', confirmText: 'Выключить' })).ok) return;
                    setS({ separateWarehouse: v });
                  }}
                  label="Отдельный склад"
                  description="Товар хранится на складе, а продают с витрины: кассир выдаёт со склада. Выключено — один остаток на всё"
                />
              </Show>
              <Field
                label="Автовыход сотрудников при простое"
                hint={
                  (s().idleLogoutMin ?? 0)
                    ? `Если ${s().idleLogoutMin} минут никто не касается экрана, сотрудник выходит из аккаунта (за минуту — предупреждение). Для общего планшета кассы. Владельца не касается.`
                    : 'Выключено: сотрудник остаётся в аккаунте, пока сам не выйдет. Удобно, когда пульт просто открыт на экране.'
                }
              >
                <Segmented
                  block
                  value={String(s().idleLogoutMin ?? 0)}
                  onChange={(v) => editable() && setS({ idleLogoutMin: Number(v) as BusinessSettings['idleLogoutMin'] })}
                  options={[
                    { value: '0', label: 'Выкл.', disabled: !editable() },
                    { value: '15', label: '15 мин', disabled: !editable() },
                    { value: '30', label: '30 мин', disabled: !editable() },
                    { value: '60', label: '1 час', disabled: !editable() },
                  ]}
                />
              </Field>
            </Card>

            <Show when={withDebts()}>
              <Card as="section" class={formStack}>
                <CardTitle>
                  <Icon name="debt" size={20} /> Долги
                </CardTitle>
                <div class={formRow}>
                  <Field label="Лимит «Обычного»" hint="Сколько можно быть должным" error={fieldErr('creditLimitNormal')}>
                    <MoneyInput value={s().creditLimitNormal} disabled={!editable()} onChange={(v) => setS({ creditLimitNormal: v ?? 0 })} />
                  </Field>
                  <Field label="Лимит «Надёжного»" error={fieldErr('creditLimitReliable')}>
                    <MoneyInput value={s().creditLimitReliable} disabled={!editable()} onChange={(v) => setS({ creditLimitReliable: v ?? 0 })} />
                  </Field>
                </div>
                <Field
                  label="Срок возврата по умолчанию, дней"
                  error={fieldErr('debtTermDays')}
                  hint="Подставляется в каждый новый долг. Кассир не может поставить срок дольше — дольше решает администратор (до года)."
                >
                  <NumberStepper
                    value={f().termText}
                    min={1}
                    max={365}
                    suffix="дн."
                    label="Срок возврата, дней"
                    disabled={!editable()}
                    onChange={(v) => {
                      const n = Number(v);
                      // В настройки попадает только настоящее значение 1–365; иначе у поля ошибка и сохранение ждёт
                      a.set({ termText: v, ...(Number.isInteger(n) && n >= 1 && n <= 365 ? { s: { ...s(), debtTermDays: n } } : {}) });
                    }}
                  />
                </Field>
                <Field label="Быстрые причины долга" hint="Через запятую — кнопки в окне «Записать долг»" error={fieldErr('debtReasons')}>
                  <Input
                    type="text"
                    value={f().reasonsText}
                    disabled={!editable()}
                    placeholder="Игра, Бар, Другое"
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      a.set({
                        reasonsText: v,
                        s: {
                          ...s(),
                          debtReasons: v
                            .split(',')
                            .map((r) => r.trim())
                            .filter(Boolean)
                            .slice(0, 12),
                        },
                      });
                    }}
                  />
                </Field>
                <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                  У клиента может быть личный лимит — он важнее. «Под наблюдением» долг записывает только администратор, «Стоп-лист» — только с причиной.
                </div>
              </Card>
            </Show>

            <Show when={withShifts()}>
              <Card as="section" class={formStack}>
                <CardTitle>
                  <Icon name="shift" size={20} /> Смена
                </CardTitle>
                <div class={formRow}>
                  <Field label="Чек-лист открытия" hint="По пункту на строку, до 20" error={fieldErr('checklistOpen')}>
                    <Textarea
                      rows={4}
                      value={f().clOpen}
                      disabled={!editable()}
                      placeholder={'Включить свет и кондиционер\nПроверить оборудование\nПересчитать кассу'}
                      onInput={(e) => a.set({ clOpen: e.currentTarget.value })}
                    />
                  </Field>
                  <Field label="Чек-лист закрытия" hint="Кассир отмечает пункты при сдаче смены" error={fieldErr('checklistClose')}>
                    <Textarea
                      rows={4}
                      value={f().clClose}
                      disabled={!editable()}
                      placeholder={'Выключить технику\nУбрать зал\nЗакрыть окна'}
                      onInput={(e) => a.set({ clClose: e.currentTarget.value })}
                    />
                  </Field>
                </div>
              </Card>
            </Show>

            <Show when={can('settings.manage') || can('reports.view')}>
              <LoyaltySettingsCard />
            </Show>
            <Show when={hasModule('debts') && (can('settings.manage') || can('reports.view'))}>
              <TrustSettingsCard />
            </Show>
            <Show when={can('settings.manage')}>
              <NumberingSettingsCard />
              <DocumentTemplatesCard />
            </Show>
          </>
        );
      }}
    </Show>
  );
}

/** Вкладка «Клуб»: карточки настроек и, если включён модуль, Telegram-бот для клиентов */
export default function BusinessTab() {
  const { hasModule } = useAuth();
  return (
    <>
      <BusinessCards />
      <Show when={hasModule('telegram')}>
        <TelegramBotCard />
      </Show>
    </>
  );
}
