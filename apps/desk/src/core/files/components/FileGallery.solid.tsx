import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { ApiError } from '../../../shared/api';
import { formatDateTime } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, IconButton, Sheet, SheetActions, Skeleton, useAction, useConfirm, useToast } from '../../../solid/shared/ui';
import { rpc } from '@/shared/rpc';
import { shrinkImage } from '../shrinkImage';
import { blobCache, loadBlob } from '../files.blobs';
import type { FileItem } from '../files.types';

/** Ссылка на картинку из кэша вкладки; при смене файла или уходе — освобождается */
function createBlobUrl(id: () => number, enabled: () => boolean = () => true) {
  const [url, setUrl] = createSignal<string | null>(null);
  createEffect(
    on([id, enabled], ([fid, en]) => {
      if (!en) return;
      let dead = false;
      let objectUrl = '';
      loadBlob(fid)
        .then((b) => {
          if (dead) return;
          objectUrl = URL.createObjectURL(b);
          setUrl(objectUrl);
        })
        .catch(() => {});
      onCleanup(() => {
        dead = true;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      });
    }),
  );
  return url;
}

function Thumb(props: { file: FileItem; onOpen: () => void }) {
  const url = createBlobUrl(
    () => props.file.id,
    () => props.file.kind === 'image',
  );
  return (
    <button type="button" onClick={() => props.onOpen()} class="flex w-28 shrink-0 flex-col gap-1 text-left" aria-label={`Открыть: ${props.file.caption || props.file.name}`}>
      <span class="grid h-28 w-28 place-items-center overflow-hidden rounded-md bg-muted">
        <Show when={props.file.kind !== 'pdf'} fallback={<Icon name="receipt" size={32} class="text-muted-foreground" />}>
          <Show when={url()}>
            <img src={url()!} alt={props.file.caption || props.file.name} class="h-full w-full object-cover" />
          </Show>
        </Show>
      </span>
      <span class="truncate text-[12px] text-muted-foreground">{props.file.caption || props.file.name}</span>
    </button>
  );
}

/**
 * Фото и документы дела : загрузка с телефона и компьютера (фото уменьшаются перед отправкой),
 * подписи, порядок, удаление. Живые данные (тема files): снимок, загруженный с телефона эксперта, появляется сам.
 */
export default function FileGallery(props: { refType: string; refId: number; canEdit: boolean; title?: string }) {
  const status = createLiveQuery({ fetch: () => rpc.files.status() });
  const list = createLiveQuery({ source: () => [props.refType, props.refId] as const, fetch: ([t, id]) => rpc.files.list({ refType: t, refId: id }), topics: ['files'] });
  const toast = useToast();
  const [busy, setBusy] = createSignal(false);
  const [open, setOpen] = createSignal<number | null>(null);
  let input!: HTMLInputElement;
  const files = () => list.data() ?? [];
  const enabled = () => status.data()?.enabled !== false;

  async function onFiles(chosen: FileList | null) {
    if (!chosen?.length) return;
    setBusy(true);
    let added = 0;
    const problems: string[] = [];
    for (const file of Array.from(chosen)) {
      try {
        const isPdf = file.type === 'application/pdf';
        const body = isPdf ? file : await shrinkImage(file);
        const name = isPdf ? file.name : file.name.replace(/\.[^.]+$/, '') + '.jpg';
        await rpc.files.upload({ refType: props.refType, refId: props.refId, file: new File([body], name, { type: body.type }) });
        added += 1;
      } catch (e) {
        problems.push(`${file.name}: ${e instanceof ApiError || e instanceof Error ? e.message : 'не удалось загрузить'}`);
      }
    }
    setBusy(false);
    input.value = '';
    await list.refresh();
    if (added) toast.success(added === 1 ? 'Файл добавлен' : `Добавлено файлов: ${added}`);
    if (problems.length) toast.error(problems.join('\n'));
  }

  const current = () => files().find((f) => f.id === open()) ?? null;
  return (
    <section class="flex flex-col gap-2.5 border-t border-border pt-3">
      <div class="flex items-center justify-between gap-2">
        <b>
          {props.title ?? 'Фото и документы'}
          <Show when={files().length > 0}>
            <span class="ml-1.5 font-normal text-muted-foreground">{files().length}</span>
          </Show>
        </b>
        <Show when={props.canEdit && enabled()}>
          <input ref={input} type="file" multiple accept="image/*,application/pdf" class="sr-only" onChange={(e) => void onFiles(e.currentTarget.files)} />
          <Button tone="ghost" size="sm" icon="camera" loading={busy()} onClick={() => input.click()}>
            Добавить
          </Button>
        </Show>
      </div>
      <Show when={!enabled()}>
        <div class="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">Хранилище файлов пока не подключено — фото и документы добавить нельзя. Обратитесь к администратору системы.</div>
      </Show>
      <Show
        when={!list.error()}
        fallback={<div class="text-[13px] text-money-out">{list.error()}</div>}
      >
        <Show when={list.data()} fallback={<Skeleton lines={2} />}>
          <Show when={files().length > 0} fallback={<Show when={enabled()}><div class="text-[13px] text-muted-foreground">Пока ничего не приложено.</div></Show>}>
            <div class="-mx-1 flex gap-2.5 overflow-x-auto px-1 pb-1">
              <For each={files()}>{(f) => <Thumb file={f} onOpen={() => setOpen(f.id)} />}</For>
            </div>
          </Show>
        </Show>
      </Show>
      <Show when={current()}>
        {(cur) => (
          <Viewer
            file={cur()}
            index={files().findIndex((f) => f.id === cur().id)}
            all={files()}
            canEdit={props.canEdit}
            refType={props.refType}
            refId={props.refId}
            onClose={() => setOpen(null)}
            onChanged={(next) => {
              list.setData(next);
              if (!next.some((f) => f.id === open())) setOpen(null);
            }}
          />
        )}
      </Show>
    </section>
  );
}

function Viewer(props: { file: FileItem; index: number; all: FileItem[]; canEdit: boolean; refType: string; refId: number; onClose: () => void; onChanged: (next: FileItem[]) => void }) {
  const url = createBlobUrl(() => props.file.id);
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const [caption, setCaption] = createSignal(props.file.caption);
  createEffect(on([() => props.file.id, () => props.file.caption], ([, c]) => setCaption(c)));

  const saveCaption = async () => {
    if (caption().trim() === props.file.caption) return;
    const r = await run(() => rpc.files.setCaption({ id: props.file.id, caption: caption().trim() }), { success: 'Подпись сохранена' });
    if (r) props.onChanged(props.all.map((f) => (f.id === props.file.id ? r : f)));
  };
  const move = async (delta: -1 | 1) => {
    const ids = props.all.map((f) => f.id);
    const j = props.index + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[props.index], ids[j]] = [ids[j], ids[props.index]];
    const r = await run(() => rpc.files.reorder({ refType: props.refType, refId: props.refId, ids }));
    if (r) props.onChanged(r);
  };
  const del = async () => {
    const c = await confirm({ title: 'Удалить файл?', message: props.file.caption || props.file.name, confirmText: 'Удалить', danger: true });
    if (!c.ok) return;
    const id = props.file.id;
    const r = await run(() => rpc.files.remove({ id }), { success: 'Файл удалён' });
    if (r) {
      blobCache.delete(id);
      props.onChanged(props.all.filter((f) => f.id !== id));
    }
  };
  return (
    <Sheet title={props.file.caption || props.file.name} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} cancelText="Закрыть" />}>
      <Show
        when={props.file.kind === 'image'}
        fallback={
          <Button tone="primary" icon="download" disabled={!url()} onClick={() => url() && window.open(url()!, '_blank', 'noopener')}>
            Открыть PDF
          </Button>
        }
      >
        <Show when={url()} fallback={<Skeleton lines={3} />}>
          <img src={url()!} alt={props.file.caption || props.file.name} class="max-h-[60vh] w-full rounded-md object-contain" />
        </Show>
      </Show>
      <div class="text-[13px] text-muted-foreground">
        {props.file.name} · {(props.file.size / 1024).toFixed(0)} КБ · {formatDateTime(props.file.createdAt)}
        {props.file.createdBy ? ` · ${props.file.createdBy}` : ''}
      </div>
      <Show when={props.canEdit}>
        <Input type="text" value={caption()} maxLength={200} placeholder="Подпись: что на снимке" aria-label="Подпись" onInput={(e) => setCaption(e.currentTarget.value)} onBlur={() => void saveCaption()} />
        <div class="flex items-center gap-2">
          <IconButton icon="chevronLeft" label="Сдвинуть раньше" disabled={props.index === 0 || pending()} onClick={() => void move(-1)} />
          <IconButton icon="chevronRight" label="Сдвинуть позже" disabled={props.index === props.all.length - 1 || pending()} onClick={() => void move(1)} />
          <span class="flex-1" />
          <Button tone="danger" size="sm" icon="trash" onClick={() => void del()}>
            Удалить
          </Button>
        </div>
      </Show>
    </Sheet>
  );
}
