/** @jsxImportSource solid-js */
import { createSignal } from 'solid-js';
import type { Industry, User } from '../../../shared/types';
import { required } from '../../../shared/validate';
import { useAuth } from '../../../solid/shared/auth';
import IndustryPicker from '../../../solid/shared/IndustryPicker.solid';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Field, Sheet, SheetActions, useAction, useFormError } from '../../../solid/shared/ui';
import * as accountApi from '../../account/account.api';

/** Новый бизнес под тем же входом (как AddBusinessSheet в BusinessSwitcher.tsx — тот остаётся в шапке на React) */
export default function AddBusinessSheet(props: { onClose: () => void; onBack: () => void }) {
  const { enterBusiness } = useAuth();
  const { run, pending } = useAction();
  const [name, setName] = createSignal('');
  const [industry, setIndustry] = createSignal<Industry | ''>('');
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название')],
    ['industry', !industry() && 'Выберите вид бизнеса'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    await run(
      async () => {
        const r = await accountApi.createBusiness<{ token: string; user: User }>({ name: name().trim(), industry: industry() });
        await enterBusiness(r.token, '/');
      },
      { onError: form.handle },
    );
  }

  return (
    <Sheet
      title="Новый бизнес"
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onBack} cancelText="Назад" primaryText="Создать и перейти" onPrimary={submit} loading={pending()} />}
    >
      <div class="flex flex-col gap-3.5">
        <div class="text-[14px] text-muted-foreground">Вход тот же — логин и пароль не меняются. Данные, сотрудники, касса и отчёты у нового бизнеса свои.</div>
        <Field label="Название *" error={form.of('name')}>
          <Input type="text" value={name()} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} placeholder="Например: Салон на Чиланзаре" />
        </Field>
        <Field label="Вид бизнеса *" error={form.of('industry')}>
          <IndustryPicker value={industry()} onChange={setIndustry} />
        </Field>
      </div>
    </Sheet>
  );
}
