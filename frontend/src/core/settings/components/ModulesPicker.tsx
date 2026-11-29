import { Icon, type IconName } from '../../../shared/icons';
import { Link } from 'react-router-dom';
import { ALWAYS_ON, DIRECTIONS, dependentsOf, MODULE_LABELS, MODULE_REQUIRES, needsOwnBusiness, withRequirements } from '../../../shared/modules';
import { Switch, itemSub, itemTitle, useConfirm } from '../../../shared/ui';
import type { ModuleKey } from '../../../shared/types';
import { Card } from '@/components/ui/card';

const names = (mods: ModuleKey[]) => mods.map((m) => `«${MODULE_LABELS[m]}»`).join(', ');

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
    if (on) {
      onChange(withRequirements(value, k));
      return;
    }
    const deps = dependentsOf(value, k);
    if (deps.length) {
      const c = await confirm({
        title: `Выключить «${MODULE_LABELS[k]}»?`,
        message: `Вместе с ним выключится ${names(deps)} — без модуля «${MODULE_LABELS[k]}» ${deps.length > 1 ? 'они не работают' : 'он не работает'}.`,
        confirmText: 'Выключить',
        danger: true,
      });
      if (!c.ok) return;
    }
    onChange(value.filter((x) => x !== k && !deps.includes(x)));
  };
  // Направление этой отрасли или включённое раньше — переключатель; остальные — отдельный бизнес
  const directions = DIRECTIONS.filter((m) => m.kind === 'direction' && (!needsOwnBusiness(industry, m.key) || value.includes(m.key)));
  const others = DIRECTIONS.filter((m) => m.kind === 'direction' && needsOwnBusiness(industry, m.key) && !value.includes(m.key)).map((m) => m.key as ModuleKey);
  // Инструмент, которому нужна недоступная здесь отрасль (доставка без магазина), не показываем
  const tools = DIRECTIONS.filter((m) => m.kind === 'tool' && (value.includes(m.key) || (m.requires as readonly string[]).every((r) => !needsOwnBusiness(industry, r) || value.includes(r as ModuleKey))));
  const grid = 'grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-2.5 max-[421px]:grid-cols-[minmax(0,1fr)]';
  const tile = (m: (typeof DIRECTIONS)[number]) => {
    const req = (MODULE_REQUIRES[m.key] ?? []) as ModuleKey[];
    const on = value.includes(m.key);
    return (
      <div
        key={m.key}
        className={`flex min-w-0 items-start gap-3 rounded-[var(--radius-sm)] border px-[14px] py-3 transition-[border-color,background] duration-200 ease-[ease] [&_[data-slot=switch-row]]:min-h-9 [&_[data-slot=switch-row]]:p-0 ${
          on ? 'border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[var(--accent-soft)]' : 'border-border bg-surface-2'
        }`}
      >
        <span className={`grid size-9 flex-none place-items-center rounded-[10px] ${on ? 'bg-primary text-white' : 'bg-surface-3 text-muted-foreground'}`} aria-hidden>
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
