import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../../shared/icons';

/** Разделы «Подробно»: заголовок со значком, между разделами — линия */
export const infoSection = 'flex flex-col gap-2.5 [section+&]:border-t [section+&]:border-border [section+&]:pt-3.5';
export const infoTitle = 'flex items-center gap-2 text-[15px] font-bold [&_.icon]:text-muted-foreground';

/** Раздел листа «Подробно о клиенте» — у ядра и у модулей (брони, визиты) */
export function InfoSection({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <section className={infoSection}>
      <h3 className={infoTitle}>
        <Icon name={icon} size={20} /> {title}
      </h3>
      {children}
    </section>
  );
}
