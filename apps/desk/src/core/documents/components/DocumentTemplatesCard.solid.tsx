import { For, Show } from 'solid-js';
import { formatDate } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Button, Skeleton, useAction, useConfirm } from '../../../solid/shared/ui';
import { rpc } from '@/shared/rpc';
import { saveFile } from '@/shared/save-file';
import type { TemplateView } from '../documents.types';

const SOURCE_TEXT = { custom: 'Свой шаблон', default: 'Стандартный шаблон', none: 'Шаблона нет' } as const;
const summary = 'min-h-10 cursor-pointer py-2 text-[14px] font-semibold text-primary';

function Row(props: { view: TemplateView; onChange: (v: TemplateView) => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  let input!: HTMLInputElement;
  const v = () => props.view;
  const pick = async (file: File | undefined) => {
    input.value = '';
    if (!file) return;
    if (v().source === 'custom' && !(await confirm({ title: 'Заменить шаблон?', message: 'Новые документы будут собираться по новому файлу. Уже выданные не меняются.', confirmText: 'Заменить' })).ok) return;
    const r = await run(() => rpc.documents.saveTemplate({ kind: v().kind, file }), { success: 'Шаблон загружен' });
    if (r) props.onChange(r);
  };
  const download = (fn: () => Promise<Blob>, name: string) => void run(async () => saveFile(await fn(), name));
  return (
    <div class="flex flex-col gap-2">
      <div class="font-semibold">{v().label}</div>
      <div class="text-[14px] text-muted-foreground">
        {SOURCE_TEXT[v().source]}
        {v().source === 'custom' && v().name ? ` — «${v().name}»` : ''}
        {v().uploadedAt ? `, загружен ${formatDate(v().uploadedAt!)}${v().uploadedBy ? ` (${v().uploadedBy})` : ''}` : ''}
      </div>
      <div class="flex flex-wrap gap-2">
        <input ref={input} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden onChange={(e) => void pick(e.currentTarget.files?.[0])} />
        <Button disabled={pending()} onClick={() => input.click()}>
          Загрузить свой шаблон
        </Button>
        <Show when={v().source !== 'none'}>
          <Button tone="ghost" disabled={pending()} onClick={() => download(() => rpc.documents.template({ kind: v().kind }), v().name ?? `${v().kind}.docx`)}>
            Скачать шаблон
          </Button>
          <Button tone="ghost" disabled={pending()} onClick={() => download(() => rpc.documents.sample({ kind: v().kind }), 'пример.docx')}>
            Пробный документ
          </Button>
        </Show>
        <Show when={v().source === 'custom'}>
          <Button
            tone="ghost"
            disabled={pending()}
            onClick={async () => {
              if (!(await confirm({ title: 'Вернуть стандартный шаблон?', message: 'Свой шаблон будет удалён с сервера. Выданные документы не меняются.', confirmText: 'Вернуть' })).ok) return;
              const r = await run(() => rpc.documents.resetTemplate({ kind: v().kind }), { success: 'Возвращён стандартный шаблон' });
              if (r) props.onChange(r);
            }}
          >
            Вернуть стандартный
          </Button>
        </Show>
      </div>
      <details>
        <summary class={summary}>Какие метки можно писать в шаблоне</summary>
        <div class="flex flex-col gap-1 pb-2 text-[13px]">
          <div class="text-muted-foreground">
            В Word впишите метку в фигурных скобках, например <b>{'{number}'}</b>. Повторяющиеся строки (таблица работ) — <b>{'{#список}'}</b> в первой ячейке строки и <b>{'{/список}'}</b> в
            последней. Метки пишите сразу целиком, без смены шрифта внутри скобок.
          </div>
          <For each={v().fields}>
            {(f) => (
              <div>
                <b>{`{${f.key}}`}</b> — {f.label}
                <Show when={f.rows}>
                  <span class="text-muted-foreground"> · в строке: {f.rows!.map((r) => `{${r.key}} ${r.label}`).join(', ')}</span>
                </Show>
              </div>
            )}
          </For>
        </div>
      </details>
    </div>
  );
}

/**
 * Шаблоны документов (как DocumentTemplatesCard.tsx): свой бланк в Word вместо стандартного. Нет видов документов у модулей —
 * карточки нет. Живые данные (тема documents): шаблон, загруженный в другом окне, появится сам.
 */
export default function DocumentTemplatesCard() {
  const q = createLiveQuery({ fetch: () => rpc.documents.list(), topics: ['documents'], key: 'kind' });
  return (
    <Show when={!(q.data() && q.data()!.length === 0)}>
      <Card as="section" class="flex flex-col gap-3">
        <CardTitle>
          <Icon name="receipt" size={20} /> Шаблоны документов
        </CardTitle>
        <Show when={q.data()} fallback={<Skeleton lines={2} />}>
          <For each={q.data()!}>{(v) => <Row view={v} onChange={(r) => q.setData(q.data()!.map((x) => (x.kind === r.kind ? r : x)))} />}</For>
        </Show>
      </Card>
    </Show>
  );
}
