import type { ModuleKey } from '../lib/modules.js';

/** Поле документа для подсказки автору шаблона: как называется метка и что в неё подставится */
export interface DocumentField {
  key: string;
  label: string;
  /** Строки повторяющегося списка (`{#key}…{/key}`): метки внутри строки */
  rows?: Array<{ key: string; label: string }>;
}

/**
 * Вид документа («заключение автоэкспертизы», «договор», «справка об обучении»): отрасль объявляет его в `src/modules.ts`,
 * а ядро хранит шаблон бизнеса, собирает документ, кэширует готовое и помнит, что и когда выдано.
 */
export interface DocumentKind {
  /** Ключ вида: `[a-z][a-z0-9_]{1,39}` */
  key: string;
  label: string;
  /** Модуль, без которого вида нет */
  module: ModuleKey;
  /** Метки, которые знает документ (показываются автору шаблона) */
  fields: DocumentField[];
  /** Образец данных: по нему проверяется загруженный шаблон и собирается «пробный» документ */
  sample: Record<string, unknown>;
  /** Размеры места под картинку, px (метки `{%имя}` в шаблоне); нет — картинок в документе нет */
  imageBox?: readonly [number, number];
  /** Шаблон по умолчанию, пока бизнес не загрузил свой (null — шаблона нет, документ собрать нельзя) */
  defaultTemplate?: () => Promise<Buffer | null>;
}

export interface TemplateView {
  kind: string;
  label: string;
  /** custom — свой шаблон бизнеса; default — стандартный; none — шаблона нет */
  source: 'custom' | 'default' | 'none';
  name: string | null;
  size: number | null;
  version: number;
  uploadedAt: string | null;
  uploadedBy: string | null;
  fields: DocumentField[];
}

export interface IssueState {
  /** Документ выдавали */
  issued: boolean;
  issuedAt: string | null;
  issuedBy: string | null;
  /** С момента выдачи данные изменились */
  editedAfterIssue: boolean;
}
