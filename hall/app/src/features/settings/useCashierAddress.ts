import { createSignal, onMount, type Accessor } from 'solid-js';
import { get, inApp } from '../../shared/api';

/**
 * Адрес кассы, который вводят в программе на компьютерах зала. Если экран открыт на самой кассе
 * (программа «Касса Tillo» или localhost), адрес берётся у сервера: он знает свои адреса в сети клуба.
 */
export function useCashierAddress(): Accessor<string> {
  const local = inApp || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const [address, setAddress] = createSignal(local ? '' : location.host);

  onMount(() => {
    if (!local) return;
    get<{ addresses: string[] }>('/network')
      .then((n) => setAddress(n.addresses.join(' или ')))
      .catch(() => {});
  });

  return () => address() || (inApp ? '' : location.host);
}
