import { useState } from 'react';
import { usePolling } from '../../shared/hooks';
import { Badge, Button, Field, Sheet, SheetActions, Skeleton, Switch, useAction, useConfirm, useFormError } from '../../shared/ui';
import { Input } from '@/components/ui/input';
import * as expertiseApi from './expertise.api';
import type { ExpertiseExpert } from './expertise.types';

/**
 * Эксперты: кто подписывает заключения. Добавить можно просто по имени (входа в систему не нужно — как в AvtoExpert Pro); сотрудник с
 * ролью «Эксперт» появляется в списке сам и видит свои дела. С делами эксперта можно только отключить: в старых заключениях имя остаётся.
 */
export default function ExpertsSheet({ onClose, onChanged, onAdded }: { onClose: () => void; onChanged: () => void; onAdded?: (e: ExpertiseExpert) => void }) {
  const list = usePolling(() => expertiseApi.experts(true), 0);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const form = useFormError([['name', !name.trim() && 'Укажите имя эксперта']]);
  const after = () => {
    list.refresh();
    onChanged();
  };

  async function add() {
    if (!form.valid()) return;
    const r = await run(() => expertiseApi.addExpert(name.trim()), { success: 'Эксперт добавлен', onError: form.handle });
    if (r) {
      setName('');
      after();
      onAdded?.(r);
    }
  }
  async function save(e: ExpertiseExpert, patch: { name?: string; active?: boolean }) {
    const r = await run(() => expertiseApi.saveExpert(e.id, { name: patch.name ?? e.name, active: patch.active ?? e.active }), { success: 'Сохранено' });
    if (r) {
      setEditing(null);
      after();
    }
  }
  async function remove(e: ExpertiseExpert) {
    if (!(await confirm({ title: `Удалить эксперта «${e.name}»?`, message: 'У эксперта нет дел, удаление безопасно.', confirmText: 'Удалить', danger: true })).ok) return;
    const r = await run(() => expertiseApi.removeExpert(e.id), { success: 'Эксперт удалён' });
    if (r) after();
  }

  return (
    <Sheet title="Эксперты" onClose={onClose} footer={<SheetActions onCancel={onClose} cancelText="Закрыть" />}>
      <div className="flex flex-col gap-3">
        <div className="text-[13px] text-muted-foreground">Имя из списка печатается в заключении. Эксперту «только по имени» входить в систему не нужно.</div>
        <Field label="Новый эксперт" error={form.of('name')}>
          <div className="flex gap-2">
            <Input type="text" value={name} maxLength={100} placeholder="Фамилия Имя" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
            <Button onClick={() => void add()} disabled={pending}>
              Добавить
            </Button>
          </div>
        </Field>
        {!list.data ? (
          <Skeleton lines={3} />
        ) : list.data.length === 0 ? (
          <div className="text-[14px] text-muted-foreground">Экспертов пока нет.</div>
        ) : (
          list.data.map((e) => (
            <div key={e.id} className="flex flex-col gap-1.5 rounded-md border border-border p-2.5">
              {editing?.id === e.id ? (
                <div className="flex gap-2">
                  <Input type="text" value={editing.name} maxLength={100} onChange={(ev) => setEditing({ id: e.id, name: ev.target.value })} aria-label="Имя эксперта" />
                  <Button size="sm" onClick={() => void save(e, { name: editing.name.trim() })} disabled={pending || !editing.name.trim()}>
                    Сохранить
                  </Button>
                  <Button size="sm" tone="ghost" onClick={() => setEditing(null)}>
                    Отмена
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <b className="[overflow-wrap:anywhere]">{e.name}</b>{' '}
                    {e.userLinked && <Badge tone="info">сотрудник</Badge>} {!e.active && <Badge tone="neutral">отключён</Badge>}
                    <div className="text-[12px] text-muted-foreground">{e.cases > 0 ? `Дел: ${e.cases}` : 'Дел нет'}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button size="sm" tone="ghost" onClick={() => setEditing({ id: e.id, name: e.name })}>
                      Переименовать
                    </Button>
                    {!e.userLinked && e.cases === 0 && (
                      <Button size="sm" tone="ghost" onClick={() => void remove(e)}>
                        Удалить
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <Switch checked={e.active} onChange={(v) => void save(e, { active: v })} disabled={pending} label="Действует (можно назначать на дела)" />
            </div>
          ))
        )}
      </div>
    </Sheet>
  );
}
