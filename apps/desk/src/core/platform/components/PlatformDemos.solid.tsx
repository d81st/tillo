import { createSignal, For, Show } from 'solid-js';
import { formatAgo } from '../../../shared/format';
import { rpc } from '../../../shared/rpc';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Alert, Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Button, ErrorState, Sheet, SheetActions, Skeleton, lineLabel, lineRow, lineStack, lineValue, useAction, useConfirm, useToast } from '../../../solid/shared/ui';

/** Старше — день в демо уже не сегодняшний */
const STALE_MS = 12 * 3_600_000;

interface Created {
  title: string;
  login: string;
  password: string;
  staff: { admin: string; cashier: string };
}

/**
 * Демо-бизнесы для переговоров (учебник, глава 34): кнопка — бизнес с месяцем правдоподобной работы, записанной
 * функциями кассира. Логин и пароль — один раз. Удаляется целиком; настоящие бизнесы так не удалить.
 */
export default function PlatformDemos() {
  const scenarios = createLiveQuery({ queryKey: ['platform.demo.scenarios'], fetch: () => rpc.platform.demo.scenarios() });
  const list = createLiveQuery({ queryKey: ['platform.demo.list'], fetch: () => rpc.platform.demo.list(), topics: ['platform'], pollMs: 3000 });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const [created, setCreated] = createSignal<Created | null>(null);

  const create = (kind: string, title: string) =>
    run(async () => {
      const r = await rpc.platform.demo.create({ kind });
      setCreated({ title, login: r.login, password: r.password, staff: r.staff });
      void list.refresh();
    });
  const remove = async (id: number, name: string) => {
    const ok = await confirm({ title: `Удалить «${name}»?`, message: 'Демо удалится целиком: точки, сессии, смены, клиенты, отчёты. Настоящие бизнесы не затрагиваются.', confirmText: 'Удалить демо', danger: true });
    if (!ok.ok) return;
    const r = await run(() => rpc.platform.demo.remove({ id }), { success: 'Демо удалено' });
    if (r) void list.refresh();
  };

  return (
    <div class="flex flex-col gap-3">
      <p class="text-[13px] text-muted-foreground">
        Бизнес для показа владельцам: месяц работы — смены, сессии, бар, расходы, долги и отчёты, записанные теми же функциями, что у кассира. Войдите под логином демо и
        показывайте как настоящий клуб. Создавайте в день встречи: «сегодня» в демо — это день создания. Наполнение идёт в фоне — несколько минут.
      </p>
      <Show when={scenarios.data()} fallback={<Skeleton lines={2} />}>
        {(s) => (
          <div class="flex flex-wrap gap-2">
            <For each={s()}>
              {(x) => (
                <Button tone="primary" icon="plus" loading={pending()} onClick={() => create(x.kind, x.title)}>
                  Создать — {x.title}
                </Button>
              )}
            </For>
          </div>
        )}
      </Show>
      <Show when={!list.error()} fallback={<ErrorState message={list.error()} onRetry={list.refresh} />}>
        <Show when={list.data()} fallback={<Skeleton lines={3} />}>
          {(rows) => (
            <Show when={rows().length} fallback={<p class="text-[14px] text-muted-foreground">Демо ещё нет.</p>}>
              <div class="flex flex-col gap-2">
                <For each={rows()}>
                  {(d) => (
                    <Card class="flex flex-wrap items-center justify-between gap-3">
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <CardTitle>{d.name}</CardTitle>
                        <span class="text-[13px] text-muted-foreground">
                          Логин владельца: <b class="font-mono">{d.owner}</b> · создано {formatAgo(Date.now() - Date.parse(d.createdAt))}
                        </span>
                        <Show when={d.building}>
                          <span class="text-[13px] text-primary">Наполняется данными… {Math.round(d.progress * 100)}%</span>
                        </Show>
                        <Show when={!d.building && Date.now() - Date.parse(d.createdAt) > STALE_MS}>
                          <span class="text-[13px] text-money-debt">Устарело: «сегодня» уже пустое, а сессии идут слишком долго. Для показа создайте новое.</span>
                        </Show>
                        <Show when={d.error}>
                          <span class="text-[13px] text-money-out">Наполнение не закончено: {d.error}. Удалите и создайте заново.</span>
                        </Show>
                      </div>
                      <Button tone="ghost" size="sm" icon="trash" class="text-money-out" disabled={d.building} onClick={() => remove(d.id, d.name)}>
                        Удалить
                      </Button>
                    </Card>
                  )}
                </For>
              </div>
            </Show>
          )}
        </Show>
      </Show>
      <Show when={created()}>
        {(c) => (
          <Sheet
            title={`Демо: ${c().title}`}
            onClose={() => setCreated(null)}
            footer={
              <SheetActions
                onCancel={() => setCreated(null)}
                cancelText="Готово"
                primaryText="Скопировать"
                onPrimary={async () => {
                  const text = `Сайт: ${window.location.origin}\nВладелец: ${c().login}\nАдминистратор: ${c().staff.admin}\nКассир: ${c().staff.cashier}\nПароль у всех: ${c().password}`;
                  try {
                    await navigator.clipboard.writeText(text);
                    toast.success('Скопировано');
                  } catch {
                    toast.error('Не удалось скопировать — перепишите вручную');
                  }
                }}
              />
            }
          >
            <Alert variant="warning">
              <Icon name="alert" size={20} />
              <span>Пароль показывается один раз. Он общий для владельца, администратора и кассира демо — так удобно показывать разные роли.</span>
            </Alert>
            <div class={lineStack}>
              <div {...lineRow()}>
                <span class={lineLabel}>Владелец</span>
                <span class={lineValue}>
                  <b class="font-mono">{c().login}</b>
                </span>
              </div>
              <div {...lineRow()}>
                <span class={lineLabel}>Администратор</span>
                <span class={lineValue}>
                  <b class="font-mono">{c().staff.admin}</b>
                </span>
              </div>
              <div {...lineRow()}>
                <span class={lineLabel}>Кассир</span>
                <span class={lineValue}>
                  <b class="font-mono">{c().staff.cashier}</b>
                </span>
              </div>
              <div {...lineRow()}>
                <span class={lineLabel}>Пароль</span>
                <span class={lineValue}>
                  <b class="font-mono">{c().password}</b>
                </span>
              </div>
            </div>
          </Sheet>
        )}
      </Show>
    </div>
  );
}
