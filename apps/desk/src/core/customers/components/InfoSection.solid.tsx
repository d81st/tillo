/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import type { IconName } from '../../../shared/icon-paths';
import { Icon } from '../../../solid/shared/icons.solid';
import { infoSection, infoTitle } from '../customers.classes';

/** Раздел листа «Подробно о клиенте» — у ядра и у модулей (брони, визиты), как InfoSection у React */
export function InfoSection(props: { icon: IconName; title: string; children: JSX.Element }) {
  return (
    <section class={infoSection}>
      <h3 class={infoTitle}>
        <Icon name={props.icon} size={20} /> {props.title}
      </h3>
      {props.children}
    </section>
  );
}
