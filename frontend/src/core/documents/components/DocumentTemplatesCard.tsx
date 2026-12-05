import { useRef } from 'react';
import { formatDate } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Skeleton, useAction, useConfirm } from '../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import * as documentsApi from '../documents.api';
import type { TemplateView } from '../documents.types';

const SOURCE_TEXT = { custom: 'Свой шаблон', default: 'Стандартный шаблон', none: 'Шаблона нет' } as const;
const summary = 'min-h-10 cursor-pointer py-2 text-[14px] font-semibold text-primary';

function Row({ view, onChange }: { view: TemplateView; onChange: (v: TemplateView) => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const pick = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    if (view.source === 'custom' && !(await confirm({ title: 'Заменить шаблон?', message: 'Новые документы будут собираться по новому файлу. Уже выданные не меняются.', confirmText: 'Заменить' })).ok) return;
    const r = await run(() => documentsApi.upload(view.kind, file, file.name), { success: 'Шаблон загружен' });
    if (r) onChange(r);
  };
  const download = (fn: () => Promise<Blob>, name: string) => void run(async () => documentsApi.saveFile(await fn(), name));
  return (
    <div className="flex flex-col gap-2">
      <div className="font-semibold">{view.label}</div>
      <div className="text-[14px] text-muted-foreground">
        {SOURCE_TEXT[view.source]}
        {view.source === 'custom' && view.name ? ` — «${view.name}»` : ''}
        {view.uploadedAt ? `, загружен ${formatDate(view.uploadedAt)}${view.uploadedBy ? ` (${view.uploadedBy})` : ''}` : ''}
      </div>
      <div className="flex flex-wrap gap-2">
        <input ref={input} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden onChange={(e) => void pick(e.target.files?.[0])} />
        <Button disabled={pending} onClick={() => input.current?.click()}>
          Загрузить свой шаблон
        </Button>
        {view.source !== 'none' && (
          <>
            <Button tone="ghost" disabled={pending} onClick={() => download(() => documentsApi.template(view.kind), view.name ?? `${view.kind}.docx`)}>
              Скачать шаблон
            </Button>
            <Button tone="ghost" disabled={pending} onClick={() => download(() => documentsApi.sample(view.kind), 'пример.docx')}>
              Пробный документ
            </Button>
          </>
        )}
        {view.source === 'custom' && (
          <Button
            tone="ghost"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm({ title: 'Вернуть стандартный шаблон?', message: 'Свой шаблон будет удалён с сервера. Выданные документы не меняются.', confirmText: 'Вернуть' })).ok) return;
              const r = await run(() => documentsApi.reset(view.kind), { success: 'Возвращён стандартный шаблон' });
              if (r) onChange(r);
            }}
          >
            Вернуть стандартный
          </Button>
        )}
      </div>
      <details>
        <summary className={summary}>Какие метки можно писать в шаблоне</summary>
        <div className="flex flex-col gap-1 pb-2 text-[13px]">
          <div className="text-muted-foreground">
            В Word впишите метку в фигурных скобках, например <b>{'{number}'}</b>. Повторяющиеся строки (таблица работ) — <b>{'{#список}'}</b> в первой ячейке строки и <b>{'{/список}'}</b> в последней.
            Метки пишите сразу целиком, без смены шрифта внутри скобок.
          </div>
          {view.fields.map((f) => (
            <div key={f.key}>
              <b>{`{${f.key}}`}</b> — {f.label}
              {f.rows && <span className="text-muted-foreground"> · в строке: {f.rows.map((r) => `{${r.key}} ${r.label}`).join(', ')}</span>}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

/**
 * Шаблоны документов: свой бланк в Word вместо стандартного. Файл проверяется при загрузке (настоящий .docx без макросов,
 * известные метки), поэтому ошибка видна сразу, а не в документе клиента. Нет видов документов у модулей — карточки нет.
 */
export default function DocumentTemplatesCard() {
  const q = usePolling(() => documentsApi.list(), 0);
  if (q.data && q.data.length === 0) return null;
  return (
    <Card asChild className="flex flex-col gap-3">
      <section>
        <CardTitle>
          <Icon name="receipt" size={20} /> Шаблоны документов
        </CardTitle>
        {!q.data ? <Skeleton lines={2} /> : q.data.map((v) => <Row key={v.kind} view={v} onChange={(r) => q.setData(q.data!.map((x) => (x.kind === r.kind ? r : x)))} />)}
      </section>
    </Card>
  );
}
