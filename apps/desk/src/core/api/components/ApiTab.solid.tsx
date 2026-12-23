import { createSignal, For, Show } from 'solid-js';
import { BRAND } from '../../../shared/brand';
import { formatAgo, formatDate } from '../../../shared/format';
import { rpc } from '../../../shared/rpc';
import { required } from '../../../shared/validate';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Link } from '../../../solid/shared/Link.solid';
import { Alert, Card, CardTitle, Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, ErrorState, Field, Segmented, Sheet, SheetActions, Skeleton, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError, useToast } from '../../../solid/shared/ui';

type Keys = Awaited<ReturnType<typeof rpc.api.list>>;

function NewKeySheet(props: { staff: Keys['staff']; onClose: () => void; onCreated: (token: string) => void }) {
  const { run, pending } = useAction();
  const [name, setName] = createSignal('');
  const [userId, setUserId] = createSignal('');
  const [days, setDays] = createSignal<'30' | '90' | '365' | 'none'>('365');
  const form = useFormError(() => [
    ['name', required(name(), 'Назовите ключ: где он будет стоять')],
    ['userId', userId() ? null : 'Выберите сотрудника'],
  ]);
  const submit = async () => {
    if (!form.valid()) return;
    const d = days();
    const r = await run(() => rpc.api.create({ name: name().trim(), userId: Number(userId()), days: d === 'none' ? null : (Number(d) as 30 | 90 | 365) }), { onError: form.handle });
    if (r) props.onCreated(r.token);
  };
  return (
    <Sheet title="Новый ключ" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Создать ключ" onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} placeholder="Например: сайт клуба" autofocus onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="От чьего имени *" hint="Ключ может ровно то, что этот сотрудник. Лучше завести отдельного — «Сайт» — и отметить только нужные права" error={form.of('userId')}>
        <NativeSelect value={userId()} onChange={(e) => setUserId(e.currentTarget.value)}>
          <option value="">Выберите сотрудника</option>
          <For each={props.staff}>{(s) => <option value={s.id}>{s.name}</option>}</For>
        </NativeSelect>
      </Field>
      <Show when={!props.staff.length}>
        <p class="m-0 text-[13px] text-muted-foreground">
          Подходящих сотрудников нет: владельцу и администратору ключ не выдают. <Link to="/staff">Завести сотрудника</Link>
        </p>
      </Show>
      <Field group label="Действует">
        <Segmented
          block
          value={days()}
          onChange={setDays}
          options={[
            { value: '30', label: '30 дней' },
            { value: '90', label: '90 дней' },
            { value: '365', label: 'Год' },
            { value: 'none', label: 'Без срока' },
          ]}
        />
      </Field>
    </Sheet>
  );
}

/** Ключ целиком — один раз: в базе остаётся только его отпечаток */
function TokenSheet(props: { token: string; onClose: () => void }) {
  const toast = useToast();
  const copy = () => navigator.clipboard.writeText(props.token).then(() => toast.success('Ключ скопирован'), () => toast.error('Не удалось скопировать — выделите ключ и скопируйте сами'));
  return (
    <Sheet title="Ключ создан" onClose={props.onClose} footer={<SheetActions onCancel={props.onClose} cancelText="Готово" />}>
      <Alert variant="warning">
        <Icon name="alert" size={20} />
        <span>Скопируйте сейчас: второй раз ключ не покажем. Потеряли — отзовите и создайте новый.</span>
      </Alert>
      <code class="rounded-md border border-border bg-surface-2 p-3 text-[14px] break-all select-all">{props.token}</code>
      <Button tone="primary" icon="copy" onClick={copy}>
        Скопировать ключ
      </Button>
      <p class="m-0 text-[13px] text-muted-foreground">Храните его на своём сервере, а не в коде страницы: кто видит ключ, тот работает от имени сотрудника.</p>
    </Sheet>
  );
}

/** Настройки → «API»: ключи для своего сайта или приложения бизнеса (учебник, глава 60) */
export default function ApiTab() {
  const q = createLiveQuery({ queryKey: ['api.keys'], fetch: () => rpc.api.list(), topics: ['api', 'users'], pollMs: 60_000 });
  const { run } = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = createSignal(false);
  const [token, setToken] = createSignal<string | null>(null);
  const base = `${window.location.origin}/api/v1`;

  const revoke = async (k: Keys['keys'][number]) => {
    const ok = await confirm({ title: `Отозвать ключ «${k.name}»?`, message: 'Сайт или приложение с этим ключом сразу перестанет работать. Вернуть ключ нельзя — только создать новый.', confirmText: 'Отозвать', danger: true });
    if (ok.ok) await run(() => rpc.api.revoke({ id: k.id }), { success: 'Ключ отозван' });
    void q.refresh();
  };

  return (
    <Show when={q.data()} fallback={<Show when={q.error()} fallback={<Skeleton card lines={4} />}>{<ErrorState message={q.error()} onRetry={() => void q.refresh()} />}</Show>}>
      {(d) => (
        <div class="flex flex-col gap-[14px] lg:grid lg:grid-cols-[3fr_2fr] lg:items-start lg:gap-4">
          <Card class="flex flex-col gap-3">
            <CardTitle>
              <Icon name="lock" size={20} /> Ключи API
              <Badge tone={d().enabled ? 'success' : 'neutral'}>{d().enabled ? 'подключён' : 'не подключён'}</Badge>
            </CardTitle>
            <Show when={!d().enabled}>
              <Alert>
                <Icon name="info" size={20} />
                <span>Доступ к API — услуга за доплату. Её подключает администратор {BRAND.name}; как связаться — во вкладке «Подписка».</span>
              </Alert>
            </Show>
            <Show when={d().keys.length} fallback={<EmptyState icon="lock" title="Ключей нет" text="Ключ нужен вашему сайту или приложению, чтобы работать с данными бизнеса." />}>
              <div class={cardList}>
                <For each={d().keys}>
                  {(k) => {
                    const expired = () => !!k.expiresAt && new Date(k.expiresAt).getTime() < Date.now();
                    return (
                      <div {...cardItem()}>
                        <div class={itemMain}>
                          <div class={itemTitle}>
                            {k.name} <span class="font-mono text-[13px] font-normal text-muted-foreground">…{k.tail}</span>
                          </div>
                          <div class={itemSub}>
                            от имени: {k.user.name} · {k.expiresAt ? `${expired() ? 'закончился' : 'до'} ${formatDate(k.expiresAt)}` : 'без срока'}
                          </div>
                          <div class={itemSub}>
                            {k.lastUsedAt ? `последний вызов ${formatAgo(Date.now() - new Date(k.lastUsedAt).getTime())}` : 'ещё не использовался'}
                            {k.calls ? ` · за 30 дней: ${k.calls.toLocaleString('ru-RU')}, отказов ${k.errors.toLocaleString('ru-RU')}` : ''}
                          </div>
                          <Show when={!k.user.active || expired()}>
                            <Badge tone="danger">{expired() ? 'срок вышел' : 'не действует: сотрудник отключён или стал администратором'}</Badge>
                          </Show>
                        </div>
                        <div class={itemSide}>
                          <Button size="sm" tone="ghost" onClick={() => void revoke(k)}>
                            Отозвать
                          </Button>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
            <Show when={d().enabled}>
              <Button tone="primary" icon="plus" onClick={() => setAdding(true)}>
                Новый ключ
              </Button>
            </Show>
          </Card>
          <Card class="flex flex-col gap-2.5">
            <CardTitle>
              <Icon name="book" size={20} /> Для разработчика
            </CardTitle>
            <p class="m-0 text-[14px] text-muted-foreground">Дизайн — ваш, данные и расчёты — {BRAND.name}. Все вызовы — POST с JSON:</p>
            <pre class="m-0 overflow-x-auto rounded-md border border-border bg-surface-2 p-3 text-[12.5px] leading-[1.5]">{`curl ${base}/products/list \\\n  -H "Authorization: Bearer tillo_…" \\\n  -H "Content-Type: application/json" \\\n  -d '{}'`}</pre>
            <Link to="/developers" class="text-[14px] font-semibold">
              Все функции с описанием
            </Link>
            <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer" class="text-[14px]">
              Файл OpenAPI — для Postman и генераторов кода
            </a>
          </Card>
          <Show when={adding()}>
            <NewKeySheet
              staff={d().staff}
              onClose={() => setAdding(false)}
              onCreated={(t) => {
                setAdding(false);
                setToken(t);
                void q.refresh();
              }}
            />
          </Show>
          <Show when={token()}>{(t) => <TokenSheet token={t()} onClose={() => setToken(null)} />}</Show>
        </div>
      )}
    </Show>
  );
}
