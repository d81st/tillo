import { createSignal, For, Show } from 'solid-js';
import { rpc } from '../../../shared/rpc';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Sheet, Skeleton, Switch, useAction } from '../../../solid/shared/ui';
import type { PlatformBusiness } from '../../account';

/** Услуги за доплату: подключает администратор системы. Отключённая услуга настройки бизнеса не стирает */
export default function ExtrasSheet(props: { business: PlatformBusiness; onClose: () => void; onChanged: () => void }) {
  const catalog = createLiveQuery({ queryKey: ['platform.extras'], fetch: () => rpc.platform.extras(), key: 'key' });
  const { run, pending } = useAction();
  const [on, setOn] = createSignal(props.business.extras);
  return (
    <Sheet title={`Услуги — ${props.business.name}`} onClose={props.onClose} locked={pending()}>
      <Show when={catalog.data()} fallback={<Skeleton lines={3} />}>
        {(list) => (
          <For each={list()}>
            {(x) => (
              <Switch
                checked={on().includes(x.key)}
                disabled={pending()}
                label={x.label}
                description={x.about}
                onChange={async (v) => {
                  const r = await run(() => rpc.platform.setExtra({ id: props.business.id, extra: x.key, on: v }), { success: v ? 'Услуга подключена' : 'Услуга отключена' });
                  if (!r) return;
                  setOn((cur) => (v ? [...cur, x.key] : cur.filter((k) => k !== x.key)));
                  props.onChanged();
                }}
              />
            )}
          </For>
        )}
      </Show>
      <p class="m-0 text-[13px] text-muted-foreground">Цена услуги задаётся там же, где цены модулей: «Подписки и тарифы». Она входит в расчёт подписки бизнеса.</p>
    </Sheet>
  );
}
