/**
 * Вложения: фото и документы дела. Компонент «Фото и документы» (на Solid) кладётся в карточку любого дела отрасли —
 * страница на Solid берёт его прямо из файла: components/FileGallery.solid.tsx.
 */
export * as filesApi from './files.api';
export type { FileItem, FilesStatus } from './files.types';
