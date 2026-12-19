/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Input } from '@/solid/components/ui/parts.solid';
import { Badge, Button, Field, Sheet, SheetActions, Skeleton, Switch, useAction, useConfirm, useFormError } from '@/solid/shared/ui';
import type { ExpertiseExpert } from './expertise.types';
import { rpc } from '@/shared/rpc';

/**
 * Эксперты: кто подписывает заключения. Добавить можно просто по имени (входа в систему не нужно); сотрудник с ролью «Эксперт»
 * появляется в списке сам и видит свои дела. С делами эксперта можно только отключить: в старых заключениях имя остаётся.
 * Живые данные (темы expertise и users): эксперт, добавленный в другом окне, и новый сотрудник-эксперт появляются сами.
 */
export default function ExpertsSheet(props: { onClose: () => void; onChanged: () => void; onAdded?: (e: ExpertiseExpert) => void }) {
  const list = createLiveQuery({ fetch: () => rpc.expertise.experts.list({ all: true }), topics: ['expertise', 'users'] });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [name, setName] = createSignal('');
  const [editing, setEditing] = createSignal<{ id: number; name: string } | null>(null);
  const form = useFormError(() => [['name', !name().trim() && 'Укажите имя эксперта']]);
  const after = () => {
    void list.refresh();
    props.onChanged();
  };

  async function add() {
    if (!form.valid()) return;
    const r = await run(() => rpc.expertise.experts.save({ name: name().trim(), active: true }), { success: 'Эксперт добавлен', onError: form.handle });
    if (r) {
      setName('');
      after();
      props.onAdded?.(r);
    }
  }
  async function save(e: ExpertiseExpert, patch: { name?: string; active?: boolean }) {
    const r = await run(() => rpc.expertise.experts.save({ id: e.id, name: patch.name ?? e.name, active: patch.active ?? e.active }), { success: 'Сохранено' });
    if (r) {
      setEditing(null);
      after();
    }
  }
  async function remove(e: ExpertiseExpert) {
    if (!(await confirm({ title: `Удалить эксперта «${e.name}»?`, message: 'У эксперта нет дел, удаление безопасно.', confirmText: 'Удалить', danger: true })).ok) return;
    const r = await run(() => rpc.expertise.experts.remove({ id: e.id }), { success: 'Эксперт удалён' });
    if (r) after();
  }

  return (
    <Sheet title="Эксперты" onClose={props.onClose} footer={<SheetActions onCancel={props.onClose} cancelText="Закрыть" />}>
      <div class="flex flex-col gap-3">
        <div class="text-[13px] text-muted-foreground">Имя из списка печатается в заключении. Эксперту «только по имени» входить в систему не нужно.</div>
        <Field label="Новый эксперт" error={form.of('name')}>
          <div class="flex gap-2">
            <Input type="text" value={name()} maxLength={100} placeholder="Фамилия Имя" onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
            <Button onClick={() => void add()} disabled={pending()}>
              Добавить
            </Button>
          </div>
        </Field>
        <Show when={list.data()} fallback={<Skeleton lines={3} />}>
          {(data) => (
            <Show when={data().length > 0} fallback={<div class="text-[14px] text-muted-foreground">Экспертов пока нет.</div>}>
              <For each={data()}>
                {(e) => (
                  <div class="flex flex-col gap-1.5 rounded-md border border-border p-2.5">
                    <Show
                      when={editing()?.id === e.id}
                      fallback={
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <div class="min-w-0">
                            <b class="[overflow-wrap:anywhere]">{e.name}</b>{' '}
                            <Show when={e.userLinked}>
                              <Badge tone="info">сотрудник</Badge>
                            </Show>{' '}
                            <Show when={!e.active}>
                              <Badge tone="neutral">отключён</Badge>
                            </Show>
                            <div class="text-[12px] text-muted-foreground">{e.cases > 0 ? `Дел: ${e.cases}` : 'Дел нет'}</div>
                          </div>
                          <div class="flex flex-wrap items-center gap-1.5">
                            <Button size="sm" tone="ghost" onClick={() => setEditing({ id: e.id, name: e.name })}>
                              Переименовать
                            </Button>
                            <Show when={!e.userLinked && e.cases === 0}>
                              <Button size="sm" tone="ghost" onClick={() => void remove(e)}>
                                Удалить
                              </Button>
                            </Show>
                          </div>
                        </div>
                      }
                    >
                      <div class="flex gap-2">
                        <Input type="text" value={editing()?.name ?? ''} maxLength={100} onInput={(ev) => setEditing({ id: e.id, name: ev.currentTarget.value })} aria-label="Имя эксперта" />
                        <Button size="sm" onClick={() => void save(e, { name: (editing()?.name ?? '').trim() })} disabled={pending() || !(editing()?.name ?? '').trim()}>
                          Сохранить
                        </Button>
                        <Button size="sm" tone="ghost" onClick={() => setEditing(null)}>
                          Отмена
                        </Button>
                      </div>
                    </Show>
                    <Switch checked={e.active} onChange={(v) => void save(e, { active: v })} disabled={pending()} label="Действует (можно назначать на дела)" />
                  </div>
                )}
              </For>
            </Show>
          )}
        </Show>
      </div>
    </Sheet>
  );
}
