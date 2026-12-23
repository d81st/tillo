import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { BRAND } from '../../../shared/brand';
import type { BrandView } from '../../../shared/brand.look';
import { rpc } from '../../../shared/rpc';
import BrandMark from '../../../solid/shared/BrandMark.solid';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import Logo from '../../../solid/shared/Logo.solid';
import { Alert, Card, CardTitle, Input, Textarea } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, Chips, ErrorState, Field, Skeleton, formStack, useAction, useFormError, useToast } from '../../../solid/shared/ui';
import { brandPicture } from '../brand.picture';
import BrandBackdrop from './BrandBackdrop.solid';

const COLORS: Array<{ value: BrandView['color']; label: string }> = [
  { value: 'blue', label: 'Синий' },
  { value: 'indigo', label: 'Индиго' },
  { value: 'violet', label: 'Фиолетовый' },
  { value: 'pink', label: 'Малиновый' },
  { value: 'red', label: 'Красный' },
  { value: 'orange', label: 'Оранжевый' },
  { value: 'gold', label: 'Золотой' },
  { value: 'green', label: 'Зелёный' },
  { value: 'teal', label: 'Бирюзовый' },
  { value: 'graphite', label: 'Графит' },
];
const BACKDROPS: Array<{ value: BrandView['backdrop']; label: string }> = [
  { value: 'glow', label: 'Свечение' },
  { value: 'waves', label: 'Волны' },
  { value: 'dots', label: 'Точки' },
  { value: 'plain', label: 'Ровный' },
  { value: 'photo', label: 'Своё фото' },
];

type Form = Pick<BrandView, 'slug' | 'color' | 'title' | 'greeting' | 'backdrop'>;
const formOf = (b: BrandView): Form => ({ slug: b.slug, color: b.color, title: b.title, greeting: b.greeting, backdrop: b.backdrop });

/** Образец страницы входа: то же, что увидят сотрудники, — меняется, пока выбирают */
function Preview(props: { brand: BrandView }) {
  const b = () => props.brand;
  return (
    <div data-brand={b().color} aria-hidden="true" class="overflow-hidden rounded-[var(--radius)] border border-border bg-background">
      <BrandBackdrop brand={b()} class="grid min-h-[420px] place-items-center p-5">
        <div class="flex w-full max-w-[280px] flex-col gap-3 rounded-[var(--radius)] border border-border bg-card p-5">
          <div class="flex flex-col items-center gap-2.5 text-center">
            <BrandMark name={b().business || '?'} logo={b().logo} size={60} />
            <b class="max-w-full font-heading text-[17px] leading-[1.25] break-words">{b().title || b().business}</b>
            <Show when={b().greeting}>
              <span class="max-w-full text-[13px] break-words text-muted-foreground">{b().greeting}</span>
            </Show>
          </div>
          <span class="h-9 rounded-md border border-border bg-surface-2" />
          <span class="h-9 rounded-md border border-border bg-surface-2" />
          <span class="grid h-10 place-items-center rounded-md bg-primary text-[14px] font-bold text-white">Войти</span>
          <span class="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
            <Logo size={14} /> Работает на {BRAND.name}
          </span>
        </div>
      </BrandBackdrop>
    </div>
  );
}

function PictureField(props: { kind: 'logo' | 'photo'; label: string; hint: string; src: string | null }) {
  const { run, pending } = useAction();
  let input!: HTMLInputElement;
  const pick = (file: File | undefined) => {
    input.value = '';
    if (file) void run(async () => rpc.brand.setPicture({ kind: props.kind, file: await brandPicture(props.kind, file) }), { success: 'Картинка сохранена' });
  };
  return (
    <Field group label={props.label} hint={props.hint}>
      <div class="flex flex-wrap items-center gap-2">
        <Show when={props.src}>
          {(src) => <img src={src()} alt="" class={props.kind === 'logo' ? 'size-11 rounded-md object-contain' : 'h-11 w-20 rounded-md object-cover'} />}
        </Show>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => pick(e.currentTarget.files?.[0])} />
        <Button loading={pending()} onClick={() => input.click()}>
          {props.src ? 'Заменить' : 'Выбрать картинку'}
        </Button>
        <Show when={props.src}>
          <Button tone="ghost" disabled={pending()} onClick={() => void run(() => rpc.brand.removePicture({ kind: props.kind }), { success: 'Картинка убрана' })}>
            Убрать
          </Button>
        </Show>
      </div>
    </Field>
  );
}

/**
 * Настройки → «Фирменный стиль»: адрес страницы, логотип, цвет, тексты и фон (учебник, глава 59). Одно на все отрасли.
 * Собрать и посмотреть образец можно до подключения услуги; посетители и сотрудники увидят его только после.
 */
export default function BrandTab() {
  const data = createLiveQuery({ queryKey: ['brand.settings'], fetch: () => rpc.brand.settings(), topics: ['brand'] });
  const { run, pending } = useAction();
  const toast = useToast();
  const [form, setForm] = createSignal<Form | null>(null);
  const [dirty, setDirty] = createSignal(false);
  // Перемены из другого окна — в форму, пока здесь ничего не начали менять
  createEffect(on(data.updatedAt, () => data.data() && !dirty() && setForm(formOf(unwrap(data.data()!.brand)))));
  const set = (p: Partial<Form>) => {
    setForm((f) => (f ? { ...f, ...p } : f));
    setDirty(true);
  };
  const errors = useFormError(() => [['slug', /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(form()?.slug ?? '') ? null : 'От 3 до 30 знаков: латинские буквы, цифры и дефис']]);
  const save = () => {
    const f = form();
    if (!f || !errors.valid()) return;
    void run(
      async () => {
        await rpc.brand.save(f);
        setDirty(false);
        await data.refresh();
      },
      { success: 'Фирменный стиль сохранён', onError: errors.handle },
    );
  };
  const link = () => `${window.location.origin}/b/${data.data()?.brand.slug ?? ''}`;
  const copy = () => navigator.clipboard.writeText(link()).then(() => toast.success('Ссылка скопирована'), () => toast.error('Не удалось скопировать — выделите адрес и скопируйте сами'));

  return (
    <Show when={data.data() && form()} fallback={<Show when={data.error()} fallback={<Skeleton card lines={6} />}>{<ErrorState message={data.error()} onRetry={() => void data.refresh()} />}</Show>}>
      {(f) => {
        const d = () => data.data()!;
        return (
          <div class="flex flex-col gap-[14px] lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
            <Card class={formStack}>
              <CardTitle>
                <Icon name="store" size={20} /> Фирменный стиль
                <Badge tone={d().enabled ? 'success' : 'neutral'}>{d().enabled ? 'подключён' : 'не подключён'}</Badge>
              </CardTitle>
              <Show
                when={d().enabled}
                fallback={
                  <Alert>
                    <Icon name="info" size={20} />
                    <span>
                      Это услуга за доплату. Соберите оформление и посмотрите образец — оно включится, когда услугу подключит администратор {BRAND.name}. Как связаться — во вкладке «Подписка».
                    </span>
                  </Alert>
                }
              >
                <Show when={d().saved} fallback={<p class="m-0 text-[14px] text-muted-foreground">Выберите оформление и нажмите «Сохранить» — страница появится сразу.</p>}>
                  <div class="flex flex-wrap items-center gap-2">
                    <a href={link()} target="_blank" rel="noreferrer" class="min-w-0 text-[14px] font-semibold break-all">
                      {link()}
                    </a>
                    <Button size="sm" onClick={copy}>
                      Скопировать
                    </Button>
                  </div>
                </Show>
              </Show>
              <Field label="Адрес страницы" error={errors.of('slug')} hint={`${window.location.host}/b/${f().slug || '…'}. Смените — старая ссылка перестанет открываться`}>
                <Input
                  type="text"
                  value={f().slug}
                  maxLength={30}
                  autocapitalize="none"
                  autocorrect="off"
                  spellcheck={false}
                  onInput={(e) => {
                    const v = e.currentTarget.value.toLowerCase().replace(/[\s_]+/g, '-');
                    e.currentTarget.value = v;
                    set({ slug: v });
                  }}
                />
              </Field>
              <Field label="Заголовок" error={errors.of('title')} hint="Пусто — название бизнеса">
                <Input type="text" value={f().title} maxLength={60} placeholder={d().brand.business} onInput={(e) => set({ title: e.currentTarget.value })} />
              </Field>
              <Field label="Приветствие" error={errors.of('greeting')}>
                <Textarea rows={2} value={f().greeting} maxLength={200} placeholder="Например: Хорошей смены!" onInput={(e) => set({ greeting: e.currentTarget.value })} />
              </Field>
              <Field group label="Цвет" hint="Кнопки, ссылки и выделение — во всей программе">
                <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Цвет">
                  <For each={COLORS}>
                    {(c) => (
                      <button
                        type="button"
                        role="radio"
                        aria-checked={f().color === c.value}
                        aria-label={c.label}
                        title={c.label}
                        data-brand={c.value}
                        class={`grid size-10 place-items-center rounded-full bg-primary text-white outline-offset-2 ${f().color === c.value ? 'outline-3 outline-primary' : ''}`}
                        onClick={() => set({ color: c.value })}
                      >
                        <Show when={f().color === c.value}>
                          <Icon name="check" size={20} />
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Field>
              <PictureField kind="logo" label="Логотип" hint="PNG с прозрачным фоном подойдёт лучше всего. Нет логотипа — первые буквы названия" src={d().brand.logo} />
              <Field group label="Фон страницы входа">
                <Chips value={f().backdrop} onChange={(v) => set({ backdrop: v })} options={BACKDROPS} />
              </Field>
              <Show when={f().backdrop === 'photo'}>
                <PictureField kind="photo" label="Фото для фона" hint="Зал, витрина, вывеска — лучше горизонтальное. Затемняется, чтобы вход читался" src={d().brand.photo} />
              </Show>
              <Button tone="primary" loading={pending()} disabled={!dirty() && d().saved} onClick={save}>
                Сохранить
              </Button>
            </Card>
            <Card class={formStack}>
              <CardTitle>
                <Icon name="eye" size={20} /> Образец
              </CardTitle>
              <Preview brand={{ ...d().brand, ...f() }} />
              <p class="m-0 text-[13px] text-muted-foreground">Логотип и цвет видны и внутри программы — в меню и на кнопках, а у кафе ещё и в меню гостя по QR.</p>
            </Card>
          </div>
        );
      }}
    </Show>
  );
}
