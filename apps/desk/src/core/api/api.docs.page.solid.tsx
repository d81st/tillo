import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { BRAND } from '../../shared/brand';
import { errorMessage } from '../../shared/api';
import Logo from '../../solid/shared/Logo.solid';
import { ErrorState, SearchBox, Skeleton } from '../../solid/shared/ui';

/** Схема JSON — столько, сколько нужно, чтобы её показать */
interface Schema {
  $ref?: string;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  additionalProperties?: Schema | boolean;
  required?: string[];
  description?: string;
  format?: string;
  default?: unknown;
}
interface Operation {
  tags: string[];
  summary?: string;
  description?: string;
  requestBody?: { content: { 'application/json': { schema: Schema } } };
  responses: Record<string, { content?: { 'application/json': { schema: Schema } } }>;
}
interface Doc {
  info: { title: string; description: string };
  paths: Record<string, { post: Operation }>;
  components: { schemas: Record<string, Schema> };
}

/** Схема → понятная запись: { id: число, name: строка, note?: строка } */
function show(s: Schema | undefined, doc: Doc, depth = 0, seen: string[] = []): string {
  if (!s) return 'что угодно';
  if (s.$ref) {
    const name = s.$ref.split('/').pop()!;
    return seen.includes(name) ? name : show(doc.components.schemas[name], doc, depth, [...seen, name]);
  }
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(' | ');
  const variants = s.anyOf ?? s.oneOf;
  if (variants) return variants.map((v) => show(v, doc, depth, seen)).join(' | ');
  if (s.allOf) return s.allOf.map((v) => show(v, doc, depth, seen)).join(' & ');
  if (s.type === 'array') return `[ ${show(s.items, doc, depth, seen)} ]`;
  if (s.properties && Object.keys(s.properties).length) {
    const pad = '  '.repeat(depth + 1);
    const lines = Object.entries(s.properties).map(([k, v]) => `${pad}${k}${s.required?.includes(k) ? '' : '?'}: ${show(v, doc, depth + 1, seen)}${v.description ? `  // ${v.description}` : ''}`);
    return `{\n${lines.join('\n')}\n${'  '.repeat(depth)}}`;
  }
  if (s.type === 'object') return typeof s.additionalProperties === 'object' ? `{ [ключ]: ${show(s.additionalProperties, doc, depth, seen)} }` : '{ … }';
  const names: Record<string, string> = { string: s.format === 'date-time' ? 'время (ISO)' : 'строка', number: 'число', integer: 'целое число', boolean: 'true | false', null: 'null' };
  return typeof s.type === 'string' ? (names[s.type] ?? s.type) : 'что угодно';
}

const code = 'm-0 max-h-[420px] overflow-auto rounded-md border border-border bg-surface-2 p-3 text-[12.5px] leading-[1.5]';

function Fn(props: { path: string; op: Operation; doc: Doc }) {
  const [open, setOpen] = createSignal(false);
  const input = () => props.op.requestBody?.content['application/json'].schema;
  const output = () => props.op.responses['200']?.content?.['application/json'].schema;
  return (
    <details class="border-b border-border last:border-0" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary class="flex min-h-12 cursor-pointer flex-col justify-center gap-0.5 px-4 py-2 hover:bg-surface-2">
        <code class="text-[14px] font-bold break-all">{props.path}</code>
        <Show when={props.op.summary}>
          <span class="text-[13px] text-muted-foreground">{props.op.summary}</span>
        </Show>
      </summary>
      <Show when={open()}>
        <div class="flex flex-col gap-2 px-4 pb-4 text-[14px]">
          <Show when={props.op.description}>
            <span class="text-muted-foreground">{props.op.description}</span>
          </Show>
          <b>Что передать</b>
          <pre class={code}>{input() ? show(input(), props.doc) : '{}'}</pre>
          <b>Что придёт</b>
          <pre class={code}>{show(output(), props.doc)}</pre>
        </div>
      </Show>
    </details>
  );
}

/** «Для разработчиков» (`/developers`): все функции API из openapi.json — открыта и без входа, данных в ней нет */
export default function ApiDocsPage() {
  const [doc, setDoc] = createSignal<Doc | null>(null);
  const [error, setError] = createSignal('');
  const [q, setQ] = createSignal('');
  const load = () => {
    setError('');
    fetch('/api/v1/openapi.json')
      .then((r) => (r.ok ? (r.json() as Promise<Doc>) : Promise.reject(new Error('Описание не открылось'))))
      .then(setDoc, (e) => setError(errorMessage(e)));
  };
  onMount(() => {
    document.title = `API — ${BRAND.name}`;
    load();
  });
  const groups = createMemo(() => {
    const d = doc();
    if (!d) return [];
    const needle = q().trim().toLowerCase();
    const by = new Map<string, Array<[string, Operation]>>();
    for (const [path, { post }] of Object.entries(d.paths)) {
      if (needle && !`${path} ${post.summary ?? ''}`.toLowerCase().includes(needle)) continue;
      by.set(post.tags[0], [...(by.get(post.tags[0]) ?? []), [path, post]]);
    }
    return [...by];
  });

  return (
    <div class="mx-auto flex min-h-dvh w-full max-w-[860px] flex-col gap-4 px-4 py-8">
      <h1 class="m-0 flex items-center gap-3 font-heading text-[24px] font-bold">
        <Logo size={36} /> {BRAND.name} API
      </h1>
      <Show when={doc()} fallback={<Show when={error()} fallback={<Skeleton lines={6} />}>{<ErrorState message={error()} onRetry={load} />}</Show>}>
        {(d) => (
          <>
            <p class="m-0 text-[15px]">{d().info.description}</p>
            <pre class={code}>{`POST ${window.location.origin}/api/v1/<функция>\nAuthorization: Bearer tillo_…        ключ бизнеса\nX-Tillo-Session: …                   вход сотрудника (функция /session), если работает человек\nIdempotency-Key: <случайная строка>  на каждое действие, которое меняет данные\n\nОтказ: { "error": "текст для человека", "code": "FORBIDDEN", "field": "phone" }`}</pre>
            <SearchBox placeholder="Найти функцию" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Найти функцию" />
            <For each={groups()} fallback={<p class="text-muted-foreground">Ничего не нашлось</p>}>
              {([name, list]) => (
                <section class="flex flex-col gap-2">
                  <h2 class="m-0 text-[13px] font-bold tracking-[0.06em] text-muted-foreground uppercase">{name}</h2>
                  <div class="overflow-hidden rounded-[var(--radius)] border border-border bg-card">
                    <For each={list}>{([path, op]) => <Fn path={path} op={op} doc={d()} />}</For>
                  </div>
                </section>
              )}
            </For>
          </>
        )}
      </Show>
    </div>
  );
}
