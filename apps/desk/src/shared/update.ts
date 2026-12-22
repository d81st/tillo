/**
 * Вышла новая сборка, а вкладка открыта со старой (учебник, глава 30). Сайт выкатывается каждой отправкой, а вкладка
 * кассы открыта весь вечер: файлов старой сборки на сервере уже нет, и раздел, который вкладка ещё не открывала, не
 * загрузится. Сервер прикладывает к каждому ответу номер своей сборки (X-Tillo-Build); разошёлся — следующий переход
 * между разделами делает полную загрузку страницы (app/root.solid.tsx). Это незаметно: со страницы и так уходят.
 */
let newer = false;

/** Ответ сервера пришёл с номером сборки: другой — у вкладки старая */
export function noteServerBuild(build: string | null): void {
  if (build && build !== __TILLO_BUILD__ && build !== 'dev') newer = true;
}

/** На сервере новая сборка — переход лучше сделать полной загрузкой страницы */
export const newBuildReady = (): boolean => newer;

const RELOAD_KEY = 'tillo.reload-at';
/**
 * Файл раздела не загрузился (старая сборка, а файлов на сервере уже нет): перезагрузить страницу — один раз за
 * полминуты, чтобы при настоящей поломке не перезагружаться по кругу. false — уже перезагружались, показать ошибку
 */
export function reloadForNewBuild(): boolean {
  const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
  if (Date.now() - last < 30_000) return false;
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  location.reload();
  return true;
}
