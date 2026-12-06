import { formatDateTime, formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import * as expertiseApi from '../expertise.api';
import type { Draft } from './useCaseDraft';

/**
 * Сводка заключения на экране: всё, что попадёт в документ, одним взглядом и без правки — чтобы проверить дело до скачивания Word.
 * Суммы строк работ — как в документе (часы × нормо-час); итоги — рядом, в панели «Итоги».
 */
export default function SummaryView({ draft }: { draft: Draft }) {
  const { view: d, basics: b } = draft;
  const history = usePolling(() => expertiseApi.events(draft.caseId), 0, [draft.caseId, draft.state]);
  const dash = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '—' : String(v));
  const facts: Array<[string, string]> = [
    ['Автомобиль', `${dash(b.carModel)}${b.carYear ? `, ${b.carYear}` : ''}`],
    ['Госномер', dash(b.plate)],
    ['VIN', dash(b.vin)],
    ['Владелец', dash(b.ownerName)],
    ['Пробег', b.mileage !== null ? `${b.mileage.toLocaleString('ru-RU')} км` : '—'],
    ['Цвет · кузов', `${dash(d.carColor)} · ${dash(d.bodyType)}`],
    ['Техпаспорт', `${dash(d.techPassport)}${d.techPassportPlace ? `, ${d.techPassportPlace}` : ''}`],
    ['Оценка', `${dash(d.productionStatus)}, класс ${dash(d.carClass)}, нормо-час ${d.hourlyRate ? formatUZS(d.hourlyRate) : '—'}`],
  ];
  const list = (title: string, rows: Array<{ key: string; text: string; sum?: number }>) =>
    rows.length > 0 && (
      <section className="flex flex-col gap-1">
        <b>{title}</b>
        {rows.map((r) => (
          <div key={r.key} className="flex items-baseline justify-between gap-3 border-b border-border py-1 text-[14px]">
            <span className="min-w-0 [overflow-wrap:anywhere]">{r.text}</span>
            {r.sum !== undefined && <span className="shrink-0 tabular-nums">{formatUZS(r.sum)}</span>}
          </div>
        ))}
      </section>
    );
  const works = (kinds: string[]) => d.works.filter((w) => kinds.includes(w.kind)).map((w, i) => ({ key: `${w.name}-${i}`, text: `${w.name}${w.hours !== null ? ` · ${w.hours} н/с` : ''}${w.qty !== 1 ? ` × ${w.qty}` : ''}`, sum: w.price }));
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-1">
        <b>Автомобиль и оценка</b>
        {facts.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 border-b border-border py-1 text-[14px]">
            <span className="text-muted-foreground">{k}</span>
            <span className="text-right [overflow-wrap:anywhere]">{v}</span>
          </div>
        ))}
      </section>
      {list('Акт осмотра', d.damages.map((x, i) => ({ key: `${x.part}-${i}`, text: `${x.part} — ${x.damage}${x.note ? ` (${x.note})` : ''}` })))}
      {list('Снятие и установка', works(['removal']))}
      {list('Ремонт', works(['repair', 'geometry']))}
      {list('Окраска и полировка', d.paint.map((p, i) => ({ key: `${p.name}-${i}`, text: `${p.name}${p.paintHours !== null ? ` · окраска ${p.paintHours} н/с` : ''}${p.polishHours ? ` · полировка ${p.polishHours} н/с` : ''}`, sum: p.paintPrice + p.polishPrice })))}
      {list('Запчасти', d.parts.map((p, i) => ({ key: `${p.name}-${i}`, text: `${p.name} × ${p.qty}`, sum: Math.round(p.qty * p.price) })))}
      {list('Материалы', d.materials.map((m, i) => ({ key: `${m.name}-${i}`, text: `${m.name} · ${m.qty} ${m.unit}`, sum: Math.round(m.qty * m.price) })))}
      {history.data && history.data.length > 0 && (
        <section className="flex flex-col gap-1 border-t border-border pt-3">
          <b>История дела</b>
          {history.data.map((e, i) => (
            <div key={`${e.at}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border py-1 text-[14px]">
              <span className="min-w-0 [overflow-wrap:anywhere]">{e.text}</span>
              <span className="shrink-0 text-[12px] text-muted-foreground">
                {e.by} · {formatDateTime(e.at)}
              </span>
            </div>
          ))}
        </section>
      )}
      {d.damages.length + d.works.length + d.parts.length === 0 && <div className="text-[14px] text-muted-foreground">Повреждения, работы и запчасти ещё не внесены.</div>}
    </div>
  );
}
