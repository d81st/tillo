/**
 * Защита от переводчика браузера (Google Переводчик в Chrome и т.п.).
 * Перевод заменяет текстовые узлы страницы своими <font>-обёртками; когда React потом обновляет
 * или убирает свой узел, его уже нет на месте — и весь экран падает с ошибкой
 * «removeChild / insertBefore: узел не является дочерним». Автоперевод отключён в index.html
 * (translate="no"), а если его включат вручную — эти две операции не роняют приложение:
 * узла, которого уже нет на месте, просто нет. Известный обходной путь (facebook/react#11538).
 */
if (typeof Node === 'function' && Node.prototype) {
  const removeChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) return child;
    return removeChild.call(this, child) as T;
  };
  const insertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    if (ref && ref.parentNode !== this) return insertBefore.call(this, node, null) as T;
    return insertBefore.call(this, node, ref) as T;
  };
}
