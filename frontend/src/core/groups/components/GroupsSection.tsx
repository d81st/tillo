import { useState } from 'react';
import { plural } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { INDUSTRIES } from '../../../shared/industry';
import { Badge, Button, Field, Menu, Sheet, SheetActions, Switch, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { required } from '../../../shared/validate';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { Group, GroupBusiness, GroupsView } from '../groups.types';
import * as groupsApi from '../groups.api';

const iconOf = (industry: string) => INDUSTRIES.find((i) => i.value === industry)?.icon ?? 'grid';

/** Новая группа или новое название: название и (для новой) хотя бы два бизнеса */
function GroupSheet({ group, candidates, onClose, onDone }: { group: Group | null; candidates: GroupBusiness[]; onClose: () => void; onDone: (v: GroupsView) => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(group?.name ?? '');
  const [picked, setPicked] = useState<number[]>(group ? [] : candidates.map((c) => c.businessId));
  const form = useFormError([
    ['name', required(name, 'Укажите название группы')],
    ['businessIds', !group && picked.length < 2 && 'Выберите хотя бы два бизнеса'],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () => (group ? groupsApi.renameGroup<GroupsView>(group.id, { name: name.trim() }) : groupsApi.createGroup<GroupsView>({ name: name.trim(), businessIds: picked })),
      { success: group ? 'Название сохранено' : 'Группа создана', onError: form.handle },
    );
    if (r) onDone(r);
  }
  return (
    <Sheet
      title={group ? 'Название группы' : 'Новая группа бизнесов'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={group ? 'Сохранить' : 'Создать группу'} onPrimary={submit} loading={pending} />}
    >
      <Field label="Название *" hint="Например: «Сеть Ислома» или «Game Group»" error={form.of('name')}>
        <Input type="text" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
      {!group && (
        <Field label="Бизнесы группы *" error={form.of('businessIds')}>
          <div className="flex flex-col gap-1">
            {candidates.map((c) => (
              <Switch
                key={c.businessId}
                checked={picked.includes(c.businessId)}
                onChange={(on) => setPicked(on ? [...picked, c.businessId] : picked.filter((x) => x !== c.businessId))}
                label={c.name}
                description={INDUSTRIES.find((i) => i.value === c.industry)?.label}
              />
            ))}
          </div>
        </Field>
      )}
      <div className="text-[13px] text-muted-foreground">
        Бизнесы останутся отдельными: своя касса, смены, сотрудники и фискальные чеки. Общими будут отчёт группы и те функции, которые вы включите и которые поддерживают все её бизнесы.
      </div>
    </Sheet>
  );
}

function GroupCard({ group, candidates, onChange }: { group: Group; candidates: GroupBusiness[]; onChange: (v: GroupsView) => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [renaming, setRenaming] = useState(false);
  const active = group.shares.filter((s) => !s.always && s.on).map((s) => s.key);

  const toggle = async (key: string, on: boolean) => {
    const next = on ? [...active, key] : active.filter((k) => k !== key);
    const r = await run(() => groupsApi.setShares<GroupsView>(group.id, next), { success: 'Сохранено' });
    if (r) onChange(r);
  };
  const remove = async (b: GroupBusiness) => {
    const last = group.businesses.length <= 2;
    const c = await confirm({
      title: `Убрать «${b.name}» из группы?`,
      message: last ? 'В группе останется один бизнес — группа распустится. Данные бизнесов не пропадут.' : 'Бизнес снова станет отдельным. Его данные не пропадут.',
      confirmText: 'Убрать',
      danger: true,
    });
    if (!c.ok) return;
    const r = await run(() => groupsApi.removeFromGroup<GroupsView>(group.id, b.businessId), { success: last ? 'Группа распущена' : 'Бизнес убран из группы' });
    if (r) onChange(r);
  };
  const dissolve = async () => {
    const c = await confirm({ title: `Распустить «${group.name}»?`, message: 'Бизнесы станут отдельными. Их данные не пропадут.', confirmText: 'Распустить', danger: true });
    if (!c.ok) return;
    const r = await run(() => groupsApi.dissolveGroup<GroupsView>(group.id), { success: 'Группа распущена' });
    if (r) onChange(r);
  };
  const add = async (b: GroupBusiness) => {
    const r = await run(() => groupsApi.addToGroup<GroupsView>(group.id, b.businessId), { success: `«${b.name}» в группе` });
    if (r) onChange(r);
  };

  return (
    <Card className="m-0 flex flex-col gap-3 p-[14px]">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <b className="block truncate font-heading text-[16px]">{group.name}</b>
          <span className="text-[13px] text-muted-foreground">{group.businesses.length} {plural(group.businesses.length, 'бизнес', 'бизнеса', 'бизнесов')} в группе</span>
        </div>
        <Menu
          label={group.name}
          items={[
            { label: 'Переименовать', icon: 'edit', onClick: () => setRenaming(true) },
            { label: 'Распустить группу', icon: 'trash', danger: true, onClick: () => void dissolve() },
          ]}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {group.businesses.map((b) => (
          <span key={b.businessId} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-surface-2 py-1 pr-1 pl-3 text-[13.5px]">
            <Icon name={iconOf(b.industry)} size={16} className="text-muted-foreground" />
            {b.name}
            <button type="button" className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-surface-3" aria-label={`Убрать «${b.name}» из группы`} onClick={() => void remove(b)} disabled={pending}>
              <Icon name="close" size={16} />
            </button>
          </span>
        ))}
        {candidates.map((b) => (
          <Button key={b.businessId} tone="secondary" size="sm" icon="plus" onClick={() => void add(b)} disabled={pending}>
            {b.name}
          </Button>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[12.5px] font-extrabold uppercase tracking-[0.05em] text-muted-foreground">Общие функции</span>
        {group.shares.map((s) => (
          <div key={s.key} className="flex flex-col gap-0.5 rounded-md border border-border px-3 py-2">
            <Switch
              checked={s.on}
              disabled={pending || s.always || (!s.on && !!s.blocker)}
              onChange={(v) => void toggle(s.key, v)}
              label={
                <span className="flex flex-wrap items-center gap-1.5">
                  {s.label}
                  {s.always && <Badge tone="success">всегда</Badge>}
                  {!s.ready && <Badge tone="info">скоро</Badge>}
                </span>
              }
              description={s.description}
            />
            {!s.on && s.blocker && s.ready && <span className="text-[12.5px] text-money-debt">{s.blocker}</span>}
          </div>
        ))}
      </div>
      {renaming && <GroupSheet group={group} candidates={[]} onClose={() => setRenaming(false)} onDone={(v) => { setRenaming(false); onChange(v); }} />}
    </Card>
  );
}

/**
 * Группы бизнесов владельца: по умолчанию бизнесы отдельные; в группе — общий отчёт и общие функции
 * («интерфейсы»), которые поддерживают все бизнесы группы.
 */
export default function GroupsSection({ onChanged }: { onChanged?: () => void }) {
  const q = usePolling(() => groupsApi.listGroups<GroupsView>(), 0);
  const [creating, setCreating] = useState(false);
  const data = q.data;
  if (!data) return null;
  const total = data.candidates.length + data.groups.reduce((s, g) => s + g.businesses.length, 0);
  // Объединять нечего — блок не показываем
  if (total < 2) return null;
  const update = (v: GroupsView) => {
    q.setData(v);
    onChanged?.();
  };
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-bold">Группы бизнесов</h2>
          <div className="text-[13px] text-muted-foreground">По умолчанию бизнесы отдельные. В группе — общий отчёт и общие функции, которые поддерживают все её бизнесы.</div>
        </div>
        {data.candidates.length >= 2 && (
          <Button tone="secondary" icon="plus" onClick={() => setCreating(true)}>
            Создать группу
          </Button>
        )}
      </div>
      {data.groups.length > 0 && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 min-[900px]:grid-cols-2">
          {data.groups.map((g) => (
            <GroupCard key={g.id} group={g} candidates={data.candidates} onChange={update} />
          ))}
        </div>
      )}
      {creating && <GroupSheet group={null} candidates={data.candidates} onClose={() => setCreating(false)} onDone={(v) => { setCreating(false); update(v); }} />}
    </section>
  );
}
