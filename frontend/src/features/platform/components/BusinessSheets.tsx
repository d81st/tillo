import { useState } from 'react';
import { SPHERES } from '../../../shared/industry';
import type { Industry } from '../../../shared/types';
import { Icon } from '../../../shared/icons';
import { Field, Sheet, SheetActions, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError, useToast } from '../../../shared/ui';
import { login, required } from '../../../shared/validate';
import type { PlatformBusiness } from '../../account';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import * as platformApi from '../platform.api';

export interface Credentials {
  title: string;
  businessName: string;
  username: string;
  tempPassword: string;
}

/** Логин и временный пароль показываются один раз: в базе хранится только хэш */
export function CredentialsSheet({ c, onClose }: { c: Credentials; onClose: () => void }) {
  const toast = useToast();
  const text = `Бизнес: ${c.businessName}\nСайт: ${window.location.origin}\nЛогин: ${c.username}\nВременный пароль: ${c.tempPassword}\nПри первом входе система попросит придумать свой пароль.`;
  return (
    <Sheet
      title={c.title}
      onClose={onClose}
      footer={
        <SheetActions
          onCancel={onClose}
          cancelText="Готово"
          primaryText="Скопировать"
          onPrimary={async () => {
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
        <span>Пароль показывается один раз. Передайте его владельцу лично — при первом входе он придумает свой.</span>
      </Alert>
      <div className={lineStack}>
        <div {...lineRow()}><span className={lineLabel}>Бизнес</span><span className={lineValue}>{c.businessName}</span></div>
        <div {...lineRow()}><span className={lineLabel}>Логин</span><span className={lineValue}><b>{c.username}</b></span></div>
        <div {...lineRow()}><span className={lineLabel}>Временный пароль</span><span className={lineValue}><b>{c.tempPassword}</b></span></div>
      </div>
    </Sheet>
  );
}

/** Новый бизнес (с владельцем и временным паролем) или новое название существующего */
export function BusinessSheet({
  business,
  onClose,
  onCreated,
  onSaved,
}: {
  business: PlatformBusiness | null;
  onClose: () => void;
  onCreated: (c: Credentials) => void;
  onSaved: () => void;
}) {
  const { run, pending } = useAction();
  const [name, setName] = useState(business?.name ?? '');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [industry, setIndustry] = useState<Industry>('game_club');
  const form = useFormError([
    ['name', required(name, 'Укажите название бизнеса')],
    ['ownerUsername', !business && login(username)],
    ['ownerFullName', !business && required(fullName, 'Укажите имя владельца')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    if (business) {
      const r = await run(() => platformApi.updateBusiness(business.id, { name: name.trim() }), { success: 'Название сохранено', onError: form.handle });
      if (r) onSaved();
      return;
    }
    const r = await run(
      () => platformApi.createBusiness<{ id: number; owner: { username: string; tempPassword: string } }>({ name: name.trim(), ownerUsername: username.trim(), ownerFullName: fullName.trim(), industry }),
      { success: 'Бизнес зарегистрирован', onError: form.handle },
    );
    if (r) onCreated({ title: 'Бизнес зарегистрирован', businessName: name.trim(), username: r.owner.username, tempPassword: r.owner.tempPassword });
  }

  return (
    <Sheet
      title={business ? `Переименовать «${business.name}»` : 'Новый бизнес'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={business ? 'Сохранить' : 'Зарегистрировать'} onPrimary={submit} loading={pending} />}
    >
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={60} placeholder="Например: Бильярд Чиланзар" onChange={(e) => setName(e.target.value)} />
      </Field>
      {!business && (
        <>
          <Field label="Отрасль" hint="Владелец сможет уточнить при первом входе">
            <NativeSelect value={industry} onChange={(e) => setIndustry(e.target.value as Industry)}>
              {SPHERES.map((s) => (
                <optgroup key={s.key} label={s.label}>
                  {s.industries.map((i) => (
                    <option key={i.value} value={i.value}>
                      {i.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Логин владельца *" hint="Латиница, цифры и _ . - ; уникален во всей системе" error={form.of('ownerUsername')}>
            <Input type="text" value={username} maxLength={30} autoCapitalize="none" autoCorrect="off" placeholder="chilanzar" onChange={(e) => setUsername(e.target.value)} />
          </Field>
          <Field label="Имя владельца *" error={form.of('ownerFullName')}>
            <Input type="text" value={fullName} maxLength={100} placeholder="Алишер" onChange={(e) => setFullName(e.target.value)} />
          </Field>
          <div className="text-[13px] text-muted-foreground">
            Система создаст временный пароль. Данные бизнеса — клиенты, долги, деньги — администратору системы не видны.
          </div>
        </>
      )}
    </Sheet>
  );
}
