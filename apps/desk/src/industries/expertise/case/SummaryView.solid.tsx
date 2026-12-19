/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { formatDateTime, formatUZS } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import * as expertiseApi from '../expertise.api';
import type { Draft } from './caseDraft';

type Row = { key: string; text: string; sum?: number };
const dash = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '—' : String(v));

function List(props: { title: string; rows: Row[] }) {
  return (
    <Show when={props.rows.length > 0}>
      <section class="flex flex-col gap-1">
        <b>{props.title}</b>
        <For each={props.rows}>
          {(r) => (
            <div class="flex items-baseline justify-between gap-3 border-b border-border py-1 text-[14px]">
              <span class="min-w-0 [overflow-wrap:anywhere]">{r.text}</span>
              <Show when={r.sum !== undefined}>
                <span class="shrink-0 tabular-nums">{formatUZS(r.sum!)}</span>
              </Show>
            </div>
          )}
        </For>
      </section>
    </Show>
  );
}

/**
 * Сводка заключения на экране: всё, что попадёт в документ, одним взглядом и без правки — чтобы проверить дело до скачивания Word.
 * История дела — живая (тема expertise): статус, оплата и правки других людей появляются сами.
 */
export default function SummaryView(props: { draft: Draft }) {
  const d = () => props.draft.view();
  const b = () => props.draft.basics();
  const history = createLiveQuery({ fetch: () => expertiseApi.events(props.draft.caseId), topics: ['expertise'] });
  const facts = (): Array<[string, string]> => [
    ['Автомобиль', `${dash(b().carModel)}${b().carYear ? `, ${b().carYear}` : ''}`],
    ['Госномер', dash(b().plate)],
    ['VIN', dash(b().vin)],
    ['Владелец', dash(b().ownerName)],
    ['Пробег', b().mileage !== null ? `${b().mileage!.toLocaleString('ru-RU')} км` : '—'],
    ['Цвет · кузов', `${dash(d().carColor)} · ${dash(d().bodyType)}`],
    ['Техпаспорт', `${dash(d().techPassport)}${d().techPassportPlace ? `, ${d().techPassportPlace}` : ''}`],
    ['Оценка', `${dash(d().productionStatus)}, класс ${dash(d().carClass)}, нормо-час ${d().hourlyRate ? formatUZS(d().hourlyRate!) : '—'}`],
  ];
  const works = (kinds: string[]): Row[] =>
    d()
      .works.filter((w) => kinds.includes(w.kind))
      .map((w, i) => ({ key: `${w.name}-${i}`, text: `${w.name}${w.hours !== null ? ` · ${w.hours} н/с` : ''}${w.qty !== 1 ? ` × ${w.qty}` : ''}`, sum: w.price }));
  return (
    <div class="flex flex-col gap-4">
      <section class="flex flex-col gap-1">
        <b>Автомобиль и оценка</b>
        <For each={facts()}>
          {([k, v]) => (
            <div class="flex justify-between gap-3 border-b border-border py-1 text-[14px]">
              <span class="text-muted-foreground">{k}</span>
              <span class="text-right [overflow-wrap:anywhere]">{v}</span>
            </div>
          )}
        </For>
      </section>
      <List title="Акт осмотра" rows={d().damages.map((x, i) => ({ key: `${x.part}-${i}`, text: `${x.part} — ${x.damage}${x.note ? ` (${x.note})` : ''}` }))} />
      <List title="Снятие и установка" rows={works(['removal'])} />
      <List title="Ремонт" rows={works(['repair', 'geometry'])} />
      <List
        title="Окраска и полировка"
        rows={d().paint.map((p, i) => ({ key: `${p.name}-${i}`, text: `${p.name}${p.paintHours !== null ? ` · окраска ${p.paintHours} н/с` : ''}${p.polishHours ? ` · полировка ${p.polishHours} н/с` : ''}`, sum: p.paintPrice + p.polishPrice }))}
      />
      <List title="Запчасти" rows={d().parts.map((p, i) => ({ key: `${p.name}-${i}`, text: `${p.name} × ${p.qty}`, sum: Math.round(p.qty * p.price) }))} />
      <List title="Материалы" rows={d().materials.map((m, i) => ({ key: `${m.name}-${i}`, text: `${m.name} · ${m.qty} ${m.unit}`, sum: Math.round(m.qty * m.price) }))} />
      <Show when={(history.data()?.length ?? 0) > 0}>
        <section class="flex flex-col gap-1 border-t border-border pt-3">
          <b>История дела</b>
          <For each={history.data()}>
            {(e) => (
              <div class="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border py-1 text-[14px]">
                <span class="min-w-0 [overflow-wrap:anywhere]">{e.text}</span>
                <span class="shrink-0 text-[12px] text-muted-foreground">
                  {e.by} · {formatDateTime(e.at)}
                </span>
              </div>
            )}
          </For>
        </section>
      </Show>
      <Show when={d().damages.length + d().works.length + d().parts.length === 0}>
        <div class="text-[14px] text-muted-foreground">Повреждения, работы и запчасти ещё не внесены.</div>
      </Show>
    </div>
  );
}
