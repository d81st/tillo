import { splitProps, type JSX } from 'solid-js';
import { useShell } from '../shell';

/**
 * Ссылка на адрес сайта: настоящий <a href> — открыть в новой вкладке, скопировать адрес; обычное нажатие — переход
 * внутри сайта, без перезагрузки; навели мышь или поставили фокус — код раздела подгружается заранее.
 */
export function Link(props: JSX.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const [local, rest] = splitProps(props, ['to', 'onClick']);
  const shell = useShell();
  return (
    <a
      href={local.to}
      onPointerEnter={() => shell.preload?.(local.to)}
      onFocus={() => shell.preload?.(local.to)}
      {...rest}
      onClick={(e) => {
        if (typeof local.onClick === 'function') local.onClick(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (rest.target && rest.target !== '_self')) return;
        e.preventDefault();
        shell.navigate(local.to);
      }}
    />
  );
}
