/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { plural } from '../../../shared/format';
import { INDUSTRIES } from '../../../shared/industry';
import { required } from '../../../shared/validate';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, Input } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, Field, Menu, Sheet, SheetActions, Switch, useAction, useConfirm, useFormError } from '../../../solid/shared/ui';
import type { Group, GroupBusiness, GroupsView } from '../groups.types';
import * as groupsApi from '../groups.api';

const iconOf = (industry: string) => INDUSTRIES.find((i) => i.value === industry)?.icon ?? 'grid';

/** Новая группа или новое название: название и (для новой) хотя бы два бизнеса */
function GroupSheet(props: { group: Group | null; candidates: GroupBusiness[]; onClose: () => void; onDone: (v: GroupsView) => void }) {
  const { run, pending } = useAction();
  const group = props.group;
  const [name, setName] = createSignal(group?.name ?? '');
  const [picked, setPicked] = createSignal<number[]>(group ? [] : props.candidates.map((c) => c.businessId));
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название группы')],
    ['businessIds', !group && picked().length < 2 && 'Выберите хотя бы два бизнеса'],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => (group ? groupsApi.renameGroup<GroupsView>(group.id, { name: name().trim() }) : groupsApi.createGroup<GroupsView>({ name: name().trim(), businessIds: picked() })), {
      success: group ? 'Название сохранено' : 'Группа создана',
      onError: form.handle,
    });
    if (r) props.onDone(r);
  }
  return (
    <Sheet
      title={group ? 'Название группы' : 'Новая группа бизнесов'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={group ? 'Сохранить' : 'Создать группу'} onPrimary={submit} loading={pending()} />}
    >
      <Field label="Название *" hint="Например: «Сеть Ислома» или «Game Group»" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} ref={(el) => queueMicrotask(() => el.focus({ preventScroll: true }))} onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Show when={!group}>
        <Field label="Бизнесы группы *" error={form.of('businessIds')}>
          <div class="flex flex-col gap-1">
            <For each={props.candidates}>
              {(c) => (
                <Switch
                  checked={picked().includes(c.businessId)}
                  onChange={(on) => setPicked(on ? [...picked(), c.businessId] : picked().filter((x) => x !== c.businessId))}
                  label={c.name}
                  description={INDUSTRIES.find((i) => i.value === c.industry)?.label}
                />
              )}
            </For>
          </div>
        </Field>
      </Show>
      <div class="text-[13px] text-muted-foreground">
        Бизнесы останутся отдельными: своя касса, смены, сотрудники и фискальные чеки. Общими будут отчёт группы и те функции, которые вы включите и которые поддерживают все её бизнесы.
      </div>
    </Sheet>
  );
}

function GroupCard(props: { group: Group; candidates: GroupBusiness[]; onChange: (v: GroupsView) => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [renaming, setRenaming] = createSignal(false);
  const g = () => props.group;
  const active = () => g().shares.filter((s) => !s.always && s.on).map((s) => s.key);

  const toggle = async (key: string, on: boolean) => {
    const next = on ? [...active(), key] : active().filter((k) => k !== key);
    const r = await run(() => groupsApi.setShares<GroupsView>(g().id, next), { success: 'Сохранено' });
    if (r) props.onChange(r);
  };
  const remove = async (b: GroupBusiness) => {
    const last = g().businesses.length <= 2;
    const c = await confirm({
      title: `Убрать «${b.name}» из группы?`,
      message: last ? 'В группе останется один бизнес — группа распустится. Данные бизнесов не пропадут.' : 'Бизнес снова станет отдельным. Его данные не пропадут.',
      confirmText: 'Убрать',
      danger: true,
    });
    if (!c.ok) return;
    const r = await run(() => groupsApi.removeFromGroup<GroupsView>(g().id, b.businessId), { success: last ? 'Группа распущена' : 'Бизнес убран из группы' });
    if (r) props.onChange(r);
  };
  const dissolve = async () => {
    const c = await confirm({ title: `Распустить «${g().name}»?`, message: 'Бизнесы станут отдельными. Их данные не пропадут.', confirmText: 'Распустить', danger: true });
    if (!c.ok) return;
    const r = await run(() => groupsApi.dissolveGroup<GroupsView>(g().id), { success: 'Группа распущена' });
    if (r) props.onChange(r);
  };
  const add = async (b: GroupBusiness) => {
    const r = await run(() => groupsApi.addToGroup<GroupsView>(g().id, b.businessId), { success: `«${b.name}» в группе` });
    if (r) props.onChange(r);
  };

  return (
    <Card class="m-0 flex flex-col gap-3 p-[14px]">
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <b class="block truncate font-heading text-[16px]">{g().name}</b>
          <span class="text-[13px] text-muted-foreground">
            {g().businesses.length} {plural(g().businesses.length, 'бизнес', 'бизнеса', 'бизнесов')} в группе
          </span>
        </div>
        <Menu
          label={g().name}
          items={[
            { label: 'Переименовать', icon: 'edit', onClick: () => setRenaming(true) },
            { label: 'Распустить группу', icon: 'trash', danger: true, onClick: () => void dissolve() },
          ]}
        />
      </div>
      <div class="flex flex-wrap gap-1.5">
        <For each={g().businesses}>
          {(b) => (
            <span class="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-surface-2 py-1 pr-1 pl-3 text-[13.5px]">
              <Icon name={iconOf(b.industry)} size={16} class="text-muted-foreground" />
              {b.name}
              <button type="button" class="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-surface-3" aria-label={`Убрать «${b.name}» из группы`} onClick={() => void remove(b)} disabled={pending()}>
                <Icon name="close" size={16} />
              </button>
            </span>
          )}
        </For>
        <For each={props.candidates}>
          {(b) => (
            <Button tone="secondary" size="sm" icon="plus" onClick={() => void add(b)} disabled={pending()}>
              {b.name}
            </Button>
          )}
        </For>
      </div>
      <div class="flex flex-col gap-1.5">
        <span class="text-[12.5px] font-extrabold uppercase tracking-[0.05em] text-muted-foreground">Общие функции</span>
        <For each={g().shares}>
          {(s) => (
            <div class="flex flex-col gap-0.5 rounded-md border border-border px-3 py-2">
              <Switch
                checked={s.on}
                disabled={pending() || s.always || (!s.on && !!s.blocker)}
                onChange={(v) => void toggle(s.key, v)}
                label={
                  <span class="flex flex-wrap items-center gap-1.5">
                    {s.label}
                    <Show when={s.always}>
                      <Badge tone="success">всегда</Badge>
                    </Show>
                    <Show when={!s.ready}>
                      <Badge tone="info">скоро</Badge>
                    </Show>
                  </span>
                }
                description={s.description}
              />
              <Show when={!s.on && s.blocker && s.ready}>
                <span class="text-[12.5px] text-money-debt">{s.blocker}</span>
              </Show>
            </div>
          )}
        </For>
      </div>
      <Show when={renaming()}>
        <GroupSheet
          group={g()}
          candidates={[]}
          onClose={() => setRenaming(false)}
          onDone={(v) => {
            setRenaming(false);
            props.onChange(v);
          }}
        />
      </Show>
    </Card>
  );
}

/**
 * Группы бизнесов владельца (как GroupsSection.tsx): по умолчанию бизнесы отдельные; в группе — общий отчёт и общие
 * функции, которые поддерживают все бизнесы группы. Живые данные (тема groups): изменение с другого устройства видно сразу.
 */
export default function GroupsSection(props: { onChanged?: () => void }) {
  const q = createLiveQuery({ fetch: () => groupsApi.listGroups<GroupsView>(), topics: ['groups'] });
  const [creating, setCreating] = createSignal(false);
  const total = () => {
    const d = q.data();
    return d ? d.candidates.length + d.groups.reduce((s, g) => s + g.businesses.length, 0) : 0;
  };
  const update = (v: GroupsView) => {
    q.setData(v);
    props.onChanged?.();
  };
  return (
    // Объединять нечего — блок не показываем
    <Show when={q.data() && total() >= 2}>
      <section class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-[15px] font-bold">Группы бизнесов</h2>
            <div class="text-[13px] text-muted-foreground">По умолчанию бизнесы отдельные. В группе — общий отчёт и общие функции, которые поддерживают все её бизнесы.</div>
          </div>
          <Show when={q.data()!.candidates.length >= 2}>
            <Button tone="secondary" icon="plus" onClick={() => setCreating(true)}>
              Создать группу
            </Button>
          </Show>
        </div>
        <Show when={q.data()!.groups.length > 0}>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-2.5 min-[900px]:grid-cols-2">
            <For each={q.data()!.groups}>{(g) => <GroupCard group={g} candidates={q.data()!.candidates} onChange={update} />}</For>
          </div>
        </Show>
        <Show when={creating()}>
          <GroupSheet
            group={null}
            candidates={q.data()!.candidates}
            onClose={() => setCreating(false)}
            onDone={(v) => {
              setCreating(false);
              update(v);
            }}
          />
        </Show>
      </section>
    </Show>
  );
}
