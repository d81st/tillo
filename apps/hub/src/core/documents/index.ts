export { documentsRoutes } from './documents.routes.js';
/** Подключить вид документа (отрасль — в src/modules.ts) */
export { registerDocumentKind } from './documents.kinds.js';
/** Собрать документ по шаблону бизнеса и узнать, менялось ли что-то после выдачи — для сервисов отраслей */
export { issueState, renderDocument } from './documents.service.js';
export type { DocumentField, DocumentKind, IssueState, TemplateView } from './documents.types.js';
