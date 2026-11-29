import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatDateTime } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Field, useAction } from '../../../shared/ui';
import { Textarea } from '@/components/ui/textarea';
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

/**
 * Сжимаем до JPEG ~150 КБ: фото хранятся в базе, а её место ограничено. Сначала 1080 px и качество 0.7,
 * потом ниже качество и меньше размер — пока снимок не уложится. Для формулы краски и «до/после» этого хватает.
 */
const TARGET_BYTES = 150_000;
async function shrinkJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const [max, quality] of [[1080, 0.7], [1080, 0.6], [960, 0.55], [800, 0.5], [640, 0.5]] as const) {
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Не удалось подготовить фото');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= TARGET_BYTES) return blob;
      if (blob && max === 640 && blob.size <= 500_000) return blob;
    }
  } finally {
    bitmap.close();
  }
  throw new Error('Фото слишком большое — снимите ближе или при меньшем разрешении');
}

function PhotoThumb({ id, onOpen }: { id: number; onOpen: (url: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    let objectUrl = '';
    salonApi.photoBlob(id).then((blob) => {
      if (dead) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {});
    return () => {
      dead = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  if (!url) return <div className="h-24 w-24 rounded-md bg-muted" />;
  return (
    <button type="button" className="h-24 w-24 overflow-hidden rounded-md" onClick={() => onOpen(url)}>
      <img src={url} alt="Фото клиента" className="h-full w-full object-cover" />
    </button>
  );
}

/** Формулы краски и фото клиента. На визите — чтобы мастер видел, что красили в прошлый раз. */
export default function ClientHistory({ customerId, visitId }: { customerId: number; visitId?: number }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const history = usePolling(() => salonApi.clientHistory<{ colors: ColorNote[]; photos: PhotoItem[] }>(customerId), 0, [customerId]);
  const [formula, setFormula] = useState('');
  const [big, setBig] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const canWrite = can('visits.manage') || can('visits.own') || can('visits.pay');
  const colors = history.data?.colors ?? [];
  const photos = history.data?.photos ?? [];

  async function saveFormula() {
    const text = formula.trim();
    if (text.length < 2) return;
    const r = await run(() => salonApi.addColor(customerId, { formula: text, visitId }), { success: 'Формула записана' });
    if (r) {
      setFormula('');
      history.refresh();
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setErr(null);
    try {
      const jpeg = await shrinkJpeg(file);
      await run(() => salonApi.addPhoto(customerId, jpeg, visitId), { success: 'Фото добавлено' });
      history.refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Не удалось добавить фото');
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <b>Краска и фото</b>
      {colors.length === 0 ? (
        <div className="text-[13px] text-muted-foreground">Формулы ещё нет — запишите, что красили, чтобы в следующий раз не вспоминать.</div>
      ) : (
        colors.slice(0, 6).map((c) => (
          <div key={c.id} className="text-[14px]">
            <div className="whitespace-pre-wrap">{c.formula}</div>
            <div className="text-[12px] text-muted-foreground">
              {formatDateTime(c.createdAt)}
              {c.author ? ` · ${c.author}` : ''}
              {visitId && c.visitId === visitId ? ' · этот визит' : ''}
            </div>
          </div>
        ))
      )}
      {canWrite && (
        <Field label="Формула">
          <Textarea value={formula} onChange={(e) => setFormula(e.target.value)} placeholder="7/1 + оксид 6% 1:1, 35 мин, корни" maxLength={400} />
          <Button className="mt-2" tone="secondary" disabled={pending || formula.trim().length < 2} onClick={saveFormula}>Записать</Button>
        </Field>
      )}
      {photos.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {photos.map((p) => (
            <div key={p.id} className="relative h-24 w-24 shrink-0">
              <PhotoThumb id={p.id} onOpen={setBig} />
              {p.canHide && (
                <button
                  type="button"
                  aria-label="Убрать фото"
                  className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-md bg-black/65 text-white"
                  onClick={async () => {
                    const r = await run(() => salonApi.hidePhoto(p.id), { success: 'Фото убрано' });
                    if (r) history.refresh();
                  }}
                >
                  <Icon name="trash" size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {canWrite && (
        <Field label="Фото" error={err ?? undefined} hint="С телефона сожмётся само">
          <input
            ref={fileRef}
            className="sr-only"
            type="file"
            accept="image/*"
            capture="environment"
            disabled={pending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void onFile(file);
            }}
          />
          <Button type="button" tone="secondary" disabled={pending} onClick={() => fileRef.current?.click()}>Добавить фото</Button>
        </Field>
      )}
      {big && (
        <button type="button" className="block w-full" onClick={() => setBig(null)}>
          <img src={big} alt="Фото клиента" className="max-h-80 w-full rounded-md object-contain" />
        </button>
      )}
    </div>
  );
}
