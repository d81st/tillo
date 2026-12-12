/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { ApiError } from '../../../shared/api';
import { formatDateTime } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Textarea } from '../../../solid/components/ui/parts.solid';
import { Button, Field, useAction } from '../../../solid/shared/ui';
import { shrinkJpeg } from '../salon.photos';
import * as salonApi from '../salon.api';

interface ColorNote {
  id: number;
  formula: string;
  visitId: number | null;
  createdAt: string;
  author: string;
}
interface PhotoItem {
  id: number;
  visitId: number | null;
  createdAt: string;
  canHide: boolean;
}

function PhotoThumb(props: { id: number; onOpen: (url: string) => void }) {
  const [url, setUrl] = createSignal<string | null>(null);
  createEffect(
    on(
      () => props.id,
      (id) => {
        let dead = false;
        let objectUrl = '';
        salonApi
          .photoBlob(id)
          .then((blob) => {
            if (dead) return;
            objectUrl = URL.createObjectURL(blob);
            setUrl(objectUrl);
          })
          .catch(() => {});
        onCleanup(() => {
          dead = true;
          if (objectUrl) URL.revokeObjectURL(objectUrl);
        });
      },
    ),
  );
  return (
    <Show when={url()} fallback={<div class="h-24 w-24 rounded-md bg-muted" />}>
      <button type="button" class="h-24 w-24 overflow-hidden rounded-md" onClick={() => props.onOpen(url()!)}>
        <img src={url()!} alt="Фото клиента" class="h-full w-full object-cover" />
      </button>
    </Show>
  );
}

/**
 * Формулы краски и фото клиента (как ClientHistory.tsx). На визите — чтобы мастер видел, что красили в прошлый раз;
 * в карточке клиента встаёт «островом». Живые данные (тема salon): формула, записанная мастером с телефона, видна сразу.
 */
export default function ClientHistory(props: { customerId: number; visitId?: number }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const history = createLiveQuery({ source: () => props.customerId, fetch: (id) => salonApi.clientHistory<{ colors: ColorNote[]; photos: PhotoItem[] }>(id), topics: ['salon'] });
  const [formula, setFormula] = createSignal('');
  const [big, setBig] = createSignal<string | null>(null);
  const [err, setErr] = createSignal<string | null>(null);
  let fileRef!: HTMLInputElement;
  const canWrite = () => can('visits.manage') || can('visits.own') || can('visits.pay');
  const colors = () => history.data()?.colors ?? [];
  const photos = () => history.data()?.photos ?? [];

  async function saveFormula() {
    const text = formula().trim();
    if (text.length < 2) return;
    const r = await run(() => salonApi.addColor(props.customerId, { formula: text, visitId: props.visitId }), { success: 'Формула записана' });
    if (r) {
      setFormula('');
      void history.refresh();
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setErr(null);
    try {
      const jpeg = await shrinkJpeg(file);
      await run(() => salonApi.addPhoto(props.customerId, jpeg, props.visitId), { success: 'Фото добавлено' });
      void history.refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Не удалось добавить фото');
    }
  }

  return (
    <div class="flex flex-col gap-2 border-t border-border pt-3">
      <b>Краска и фото</b>
      <Show when={colors().length > 0} fallback={<div class="text-[13px] text-muted-foreground">Формулы ещё нет — запишите, что красили, чтобы в следующий раз не вспоминать.</div>}>
        <For each={colors().slice(0, 6)}>
          {(c) => (
            <div class="text-[14px]">
              <div class="whitespace-pre-wrap">{c.formula}</div>
              <div class="text-[12px] text-muted-foreground">
                {formatDateTime(c.createdAt)}
                {c.author ? ` · ${c.author}` : ''}
                {props.visitId && c.visitId === props.visitId ? ' · этот визит' : ''}
              </div>
            </div>
          )}
        </For>
      </Show>
      <Show when={canWrite()}>
        <Field label="Формула">
          <Textarea value={formula()} onInput={(e) => setFormula(e.currentTarget.value)} placeholder="7/1 + оксид 6% 1:1, 35 мин, корни" maxLength={400} />
          <Button class="mt-2" tone="secondary" disabled={pending() || formula().trim().length < 2} onClick={() => void saveFormula()}>
            Записать
          </Button>
        </Field>
      </Show>
      <Show when={photos().length > 0}>
        <div class="flex gap-2 overflow-x-auto">
          <For each={photos()}>
            {(p) => (
              <div class="relative h-24 w-24 shrink-0">
                <PhotoThumb id={p.id} onOpen={setBig} />
                <Show when={p.canHide}>
                  <button
                    type="button"
                    aria-label="Убрать фото"
                    class="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-md bg-black/65 text-white"
                    onClick={async () => {
                      const r = await run(() => salonApi.hidePhoto(p.id), { success: 'Фото убрано' });
                      if (r) void history.refresh();
                    }}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={canWrite()}>
        <Field label="Фото" error={err() ?? undefined} hint="С телефона сожмётся само">
          <input
            ref={fileRef}
            class="sr-only"
            type="file"
            accept="image/*"
            capture="environment"
            disabled={pending()}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              void onFile(file);
            }}
          />
          <Button type="button" tone="secondary" disabled={pending()} onClick={() => fileRef.click()}>
            Добавить фото
          </Button>
        </Field>
      </Show>
      <Show when={big()}>
        <button type="button" class="block w-full" onClick={() => setBig(null)}>
          <img src={big()!} alt="Фото клиента" class="max-h-80 w-full rounded-md object-contain" />
        </button>
      </Show>
    </div>
  );
}
