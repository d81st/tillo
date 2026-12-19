import { Icon, type IconName } from '../../../shared/icons';
import { Link } from 'react-router-dom';
import { ALWAYS_ON } from '../../../shared/modules';
import { moduleNames as names, pickerGrid as grid, pickerGroups, requirementsOf, tileClass, tileIconClass, toggleModule, type Direction } from '../settings.modules';
import { Switch, itemSub, itemTitle, useConfirm } from '../../../shared/ui';
import type { ModuleKey } from '../../../shared/types';
import { Card } from '@/components/ui/card';

/**
 * Все модули на одном экране: постоянные — с замком, остальные — переключатели.
 * Направления (целые отрасли) — только те, что бывают в одном заведении с этой отраслью; другие —
 * отдельным бизнесом (подсказка со ссылкой). Инструменты включаются в любом бизнесе.
 * Связанные модули: включили модуль — включаются и нужные ему (бронь → точки, бот → долги);
 * выключаете нужный другим — спрашиваем и выключаем вместе с зависимыми.
 */
export default function ModulesPicker({
  value,
  onChange,
  disabled,
  industry,
  showBusinessesLink = true,
}: {
  value: ModuleKey[];
  onChange: (v: ModuleKey[]) => void;
  disabled?: boolean;
  industry: string;
  /** Ссылка «Все мои бизнесы» — не на первом входе, где бизнес ещё не создан до конца */
  showBusinessesLink?: boolean;
}) {
  const confirm = useConfirm();
  const toggle = async (k: ModuleKey, on: boolean) => {
    const next = await toggleModule(value, k, on, confirm);
    if (next) onChange(next);
  };
  const { directions, others, tools } = pickerGroups(value, industry);
  const tile = (m: Direction) => {
    const req = requirementsOf(m.key);
    const on = value.includes(m.key);
    return (
      <div key={m.key} className={tileClass(on)}>
        <span className={tileIconClass(on)} aria-hidden>
          <Icon name={m.icon as IconName} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <Switch checked={on} disabled={disabled} onChange={(v) => void toggle(m.key, v)} label={m.label} description={m.description} />
          {req.length > 0 && (
            <div className={`mt-1 flex items-center gap-1 text-[12px] ${req.every((r) => value.includes(r)) ? 'text-muted-foreground' : 'text-money-debt'}`}>
              <Icon name="chevronRight" size={16} /> Работает вместе с {req.length > 1 ? 'модулями' : 'модулем'} {names(req)}
              {on ? '' : ' — включится сам'}
            </div>
          )}
        </div>
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-2.5">
      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Всегда включены</b>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4 gap-y-2">
          {ALWAYS_ON.map((m) => (
            <div className="flex min-w-0 items-start gap-2.5 py-1.5" key={m.label}>
              <Icon name={m.icon as IconName} size={20} className="mt-0.5 flex-none text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className={itemTitle}>{m.label}</div>
                <div className={itemSub}>{m.description}</div>
              </div>
              <Icon name="lock" size={16} className="flex-none text-faint" />
            </div>
          ))}
        </div>
      </Card>
      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Направления</b>
        <div className="text-[13px] text-muted-foreground">Чем занимается заведение. Касса, клиенты и отчёт — общие для включённых направлений.</div>
        <div className={grid}>{directions.map(tile)}</div>
        {others.length > 0 && (
          <div className="flex items-start gap-2 rounded-[var(--radius-sm)] bg-surface-2 px-3 py-2.5 text-[13px] text-muted-foreground">
            <Icon name="info" size={16} className="mt-0.5 flex-none" />
            <span>
              {names(others)} — отдельные заведения со своей кассой и сотрудниками. Для них создайте отдельный бизнес
              {showBusinessesLink ? (
                <>
                  {' '}в <Link to="/businesses" className="text-primary underline-offset-2 hover:underline">«Все мои бизнесы»</Link>
                </>
              ) : ' после настройки этого'}
              .
            </span>
          </div>
        )}
      </Card>
      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Инструменты</b>
        <div className="text-[13px] text-muted-foreground">Включаются в любом бизнесе и работают вместе с направлениями.</div>
        <div className={grid}>{tools.map(tile)}</div>
      </Card>
    </div>
  );
}
