import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../shared/api';
import { usePolling } from '../../../shared/hooks';
import { formatDateTime } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Button, IconButton, Sheet, SheetActions, Skeleton, useAction, useConfirm, useToast } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import * as filesApi from '../files.api';
import { shrinkImage } from '../shrinkImage';
import type { FileItem } from '../files.types';

/** Копии уже открытых картинок — в памяти вкладки (после перезагрузки и выхода пропадают); не больше 80 штук */
const blobCache = new Map<number, Blob>();
async function loadBlob(id: number): Promise<Blob> {
  const hit = blobCache.get(id);
  if (hit) return hit;
  const b = await filesApi.blob(id);
  blobCache.set(id, b);
  if (blobCache.size > 80) blobCache.delete(blobCache.keys().next().value!);
  return b;
}

function useBlobUrl(id: number, enabled = true): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let dead = false;
    let objectUrl = '';
    loadBlob(id)
      .then((b) => {
        if (dead) return;
        objectUrl = URL.createObjectURL(b);
        setUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      dead = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, enabled]);
  return url;
}

function Thumb({ file, onOpen }: { file: FileItem; onOpen: () => void }) {
  const url = useBlobUrl(file.id, file.kind === 'image');
  return (
    <button type="button" onClick={onOpen} className="flex w-28 shrink-0 flex-col gap-1 text-left" aria-label={`Открыть: ${file.caption || file.name}`}>
      <span className="grid h-28 w-28 place-items-center overflow-hidden rounded-md bg-muted">
        {file.kind === 'pdf' ? <Icon name="receipt" size={32} className="text-muted-foreground" /> : url ? <img src={url} alt={file.caption || file.name} className="h-full w-full object-cover" /> : null}
      </span>
      <span className="truncate text-[12px] text-muted-foreground">{file.caption || file.name}</span>
    </button>
  );
}

/**
 * Фото и документы дела: загрузка с телефона и компьютера (фото уменьшаются перед отправкой), подписи, порядок, удаление.
 * `canEdit` — можно ли добавлять и менять; смотреть могут все, кому дело открыто (решает отрасль на сервере).
 */
export default function FileGallery({ refType, refId, canEdit, title = 'Фото и документы' }: { refType: string; refId: number; canEdit: boolean; title?: string }) {
  const status = usePolling(() => filesApi.status(), 0);
  const list = usePolling(() => filesApi.list(refType, refId), 0, [refType, refId]);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const files = list.data ?? [];
  const enabled = status.data?.enabled !== false;

  async function onFiles(chosen: FileList | null) {
    if (!chosen?.length) return;
    setBusy(true);
    let added = 0;
    const problems: string[] = [];
    for (const file of Array.from(chosen)) {
      try {
        const isPdf = file.type === 'application/pdf';
        const body = isPdf ? file : await shrinkImage(file);
        await filesApi.upload(refType, refId, body, isPdf ? file.name : file.name.replace(/\.[^.]+$/, '') + '.jpg');
        added += 1;
      } catch (e) {
        problems.push(`${file.name}: ${e instanceof ApiError || e instanceof Error ? e.message : 'не удалось загрузить'}`);
      }
    }
    setBusy(false);
    if (input.current) input.current.value = '';
    await list.refresh();
    if (added) toast.success(added === 1 ? 'Файл добавлен' : `Добавлено файлов: ${added}`);
    if (problems.length) toast.error(problems.join('\n'));
  }

  const current = files.find((f) => f.id === open) ?? null;
  return (
    <section className="flex flex-col gap-2.5 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <b>
          {title}
          {files.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{files.length}</span>}
        </b>
        {canEdit && enabled && (
          <>
            <input ref={input} type="file" multiple accept="image/*,application/pdf" className="sr-only" onChange={(e) => onFiles(e.target.files)} />
            <Button tone="ghost" size="sm" icon="camera" loading={busy} onClick={() => input.current?.click()}>
              Добавить
            </Button>
          </>
        )}
      </div>
      {!enabled && <div className="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">Хранилище файлов пока не подключено — фото и документы добавить нельзя. Обратитесь к администратору системы.</div>}
      {list.error ? (
        <div className="text-[13px] text-money-out">{list.error}</div>
      ) : !list.data ? (
        <Skeleton lines={2} />
      ) : files.length === 0 ? (
        enabled && <div className="text-[13px] text-muted-foreground">Пока ничего не приложено.</div>
      ) : (
        <div className="-mx-1 flex gap-2.5 overflow-x-auto px-1 pb-1">
          {files.map((f) => (
            <Thumb key={f.id} file={f} onOpen={() => setOpen(f.id)} />
          ))}
        </div>
      )}
      {current && (
        <Viewer
          file={current}
          index={files.findIndex((f) => f.id === current.id)}
          all={files}
          canEdit={canEdit}
          refType={refType}
          refId={refId}
          onClose={() => setOpen(null)}
          onChanged={(next) => {
            list.setData(next);
            if (!next.some((f) => f.id === current.id)) setOpen(null);
          }}
        />
      )}
    </section>
  );
}

function Viewer({ file, index, all, canEdit, refType, refId, onClose, onChanged }: { file: FileItem; index: number; all: FileItem[]; canEdit: boolean; refType: string; refId: number; onClose: () => void; onChanged: (next: FileItem[]) => void }) {
  const url = useBlobUrl(file.id);
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const [caption, setCaption] = useState(file.caption);
  useEffect(() => setCaption(file.caption), [file.id, file.caption]);

  const saveCaption = async () => {
    if (caption.trim() === file.caption) return;
    const r = await run(() => filesApi.setCaption(file.id, caption.trim()), { success: 'Подпись сохранена' });
    if (r) onChanged(all.map((f) => (f.id === file.id ? r : f)));
  };
  const move = async (delta: -1 | 1) => {
    const ids = all.map((f) => f.id);
    const j = index + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    const r = await run(() => filesApi.reorder(refType, refId, ids));
    if (r) onChanged(r);
  };
  const del = async () => {
    const c = await confirm({ title: 'Удалить файл?', message: file.caption || file.name, confirmText: 'Удалить', danger: true });
    if (!c.ok) return;
    const r = await run(() => filesApi.remove(file.id), { success: 'Файл удалён' });
    if (r) {
      blobCache.delete(file.id);
      onChanged(all.filter((f) => f.id !== file.id));
    }
  };
  return (
    <Sheet title={file.caption || file.name} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} cancelText="Закрыть" />}>
      {file.kind === 'image' ? (
        url ? <img src={url} alt={file.caption || file.name} className="max-h-[60vh] w-full rounded-md object-contain" /> : <Skeleton lines={3} />
      ) : (
        <Button tone="primary" icon="download" disabled={!url} onClick={() => url && window.open(url, '_blank', 'noopener')}>
          Открыть PDF
        </Button>
      )}
      <div className="text-[13px] text-muted-foreground">
        {file.name} · {(file.size / 1024).toFixed(0)} КБ · {formatDateTime(file.createdAt)}
        {file.createdBy ? ` · ${file.createdBy}` : ''}
      </div>
      {canEdit && (
        <>
          <Input type="text" value={caption} maxLength={200} placeholder="Подпись: что на снимке" aria-label="Подпись" onChange={(e) => setCaption(e.target.value)} onBlur={saveCaption} />
          <div className="flex items-center gap-2">
            <IconButton icon="chevronLeft" label="Сдвинуть раньше" disabled={index === 0 || pending} onClick={() => move(-1)} />
            <IconButton icon="chevronRight" label="Сдвинуть позже" disabled={index === all.length - 1 || pending} onClick={() => move(1)} />
            <span className="flex-1" />
            <Button tone="danger" size="sm" icon="trash" onClick={del}>
              Удалить
            </Button>
          </div>
        </>
      )}
    </Sheet>
  );
}
