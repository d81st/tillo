/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { SPHERES } from '../../../shared/industry';
import type { Industry } from '../../../shared/types';
import { Icon } from '../../../solid/shared/icons.solid';
import { Field, Sheet, SheetActions, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError, useToast } from '../../../solid/shared/ui';
import { login, required } from '../../../shared/validate';
import type { PlatformBusiness } from '../../account';
import { Alert, Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { rpc } from '../../../shared/rpc';

export interface Credentials {
  title: string;
  businessName: string;
  username: string;
  tempPassword: string;
}

/** Логин и временный пароль показываются один раз: в базе хранится только хэш */
export function CredentialsSheet(props: { c: Credentials; onClose: () => void }) {
  const toast = useToast();
  const text = () =>
    `Бизнес: ${props.c.businessName}\nСайт: ${window.location.origin}\nЛогин: ${props.c.username}\nВременный пароль: ${props.c.tempPassword}\nПри первом входе система попросит придумать свой пароль.`;
  return (
    <Sheet
      title={props.c.title}
      onClose={props.onClose}
      footer={
        <SheetActions
          onCancel={props.onClose}
          cancelText="Готово"
          primaryText="Скопировать"
          onPrimary={async () => {
            try {
              await navigator.clipboard.writeText(text());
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
        <span>Пароль показывается один раз. Передайте его владельцу лично — при первом входе он придумает свой.</span>
      </Alert>
      <div class={lineStack}>
        <div {...lineRow()}>
          <span class={lineLabel}>Бизнес</span>
          <span class={lineValue}>{props.c.businessName}</span>
        </div>
        <div {...lineRow()}>
          <span class={lineLabel}>Логин</span>
          <span class={lineValue}>
            <b>{props.c.username}</b>
          </span>
        </div>
        <div {...lineRow()}>
          <span class={lineLabel}>Временный пароль</span>
          <span class={lineValue}>
            <b>{props.c.tempPassword}</b>
          </span>
        </div>
      </div>
    </Sheet>
  );
}

/** Новый бизнес (с владельцем и временным паролем) или новое название существующего */
export function BusinessSheet(props: { business: PlatformBusiness | null; onClose: () => void; onCreated: (c: Credentials) => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = createSignal(props.business?.name ?? '');
  const [username, setUsername] = createSignal('');
  const [fullName, setFullName] = createSignal('');
  const [industry, setIndustry] = createSignal<Industry>('game_club');
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название бизнеса')],
    ['ownerUsername', !props.business && login(username())],
    ['ownerFullName', !props.business && required(fullName(), 'Укажите имя владельца')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const b = props.business;
    if (b) {
      const r = await run(() => rpc.platform.renameBusiness({ id: b.id, name: name().trim() }), { success: 'Название сохранено', onError: form.handle });
      if (r) props.onSaved();
      return;
    }
    const r = await run(() => rpc.platform.createBusiness({ name: name().trim(), ownerUsername: username().trim(), ownerFullName: fullName().trim(), industry: industry() }), {
      success: 'Бизнес зарегистрирован',
      onError: form.handle,
    });
    if (r) props.onCreated({ title: 'Бизнес зарегистрирован', businessName: name().trim(), username: r.owner.username, tempPassword: r.owner.tempPassword });
  }

  return (
    <Sheet
      title={props.business ? `Переименовать «${props.business.name}»` : 'Новый бизнес'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={props.business ? 'Сохранить' : 'Зарегистрировать'} onPrimary={submit} loading={pending()} />}
    >
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} placeholder="Например: Бильярд Чиланзар" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Show when={!props.business}>
        <Field label="Отрасль" hint="Владелец сможет уточнить при первом входе">
          <NativeSelect value={industry()} onChange={(e) => setIndustry(e.currentTarget.value as Industry)}>
            <For each={SPHERES}>
              {(s) => (
                <optgroup label={s.label}>
                  <For each={s.industries}>{(i) => <option value={i.value}>{i.label}</option>}</For>
                </optgroup>
              )}
            </For>
          </NativeSelect>
        </Field>
        <Field label="Логин владельца *" hint="Латиница, цифры и _ . - ; уникален во всей системе" error={form.of('ownerUsername')}>
          <Input type="text" value={username()} maxLength={30} autocapitalize="none" autocorrect="off" placeholder="chilanzar" onInput={(e) => setUsername(e.currentTarget.value)} />
        </Field>
        <Field label="Имя владельца *" error={form.of('ownerFullName')}>
          <Input type="text" value={fullName()} maxLength={100} placeholder="Алишер" onInput={(e) => setFullName(e.currentTarget.value)} />
        </Field>
        <div class="text-[13px] text-muted-foreground">Система создаст временный пароль. Данные бизнеса — клиенты, долги, деньги — администратору системы не видны.</div>
      </Show>
    </Sheet>
  );
}
