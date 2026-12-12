/** @jsxImportSource solid-js */
import { onCleanup, onMount } from 'solid-js';
import type { PageLoader } from '../../shared/screens';
import { useShell } from '../shell';

/**
 * Часть на React внутри страницы на Solid (переходное: вкладки модулей, чей раздел ещё не переведён — точки, план зала,
 * тарифы). Узел не влияет на раскладку (display: contents); саму часть рисует оболочка порталом — со своим входом,
 * уведомлениями и подтверждениями. Когда раздел модуля перейдёт на Solid, эта деталь уйдёт вместе с оболочкой на React.
 */
export function ReactPart(props: { load: PageLoader }) {
  let host!: HTMLDivElement;
  const shell = useShell();
  onMount(() => onCleanup(shell.reactPart(host, props.load)));
  return <div ref={host} data-react-part="" style={{ display: 'contents' }} />;
}
