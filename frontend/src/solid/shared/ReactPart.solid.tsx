/** @jsxImportSource solid-js */
import { createEffect, onCleanup, onMount } from 'solid-js';
import type { PartLoader } from '../../shared/screens';
import { useShell } from '../shell';

/**
 * Часть на React внутри страницы на Solid (переходное: части раздела, который ещё не переведён, — вкладки точек, плана
 * зала и тарифов в настройках, окно запуска сессии в «Бронях»). Узел не влияет на раскладку (display: contents); саму
 * часть рисует оболочка порталом — со своим входом, уведомлениями и подтверждениями. Свойства живые: поменялись —
 * часть перерисуется с новыми. Когда раздел перейдёт на Solid, эта деталь уйдёт вместе с оболочкой на React.
 */
export function ReactPart<P extends object>(props: { load: PartLoader<P>; props?: P }) {
  let host!: HTMLDivElement;
  const shell = useShell();
  onMount(() => {
    const part = shell.reactPart(host, props.load, props.props ?? ({} as P));
    createEffect(() => part.update(props.props ?? ({} as P)));
    onCleanup(part.remove);
  });
  return <div ref={host} data-react-part="" style={{ display: 'contents' }} />;
}
