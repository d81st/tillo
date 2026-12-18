import { useEffect, useState } from 'react';
import { get } from '../../shared/api';

/**
 * Адрес кассы, который вводят в программе на компьютерах зала. Если экран открыт на самой кассе
 * (localhost), адрес берётся у сервера: он знает свои адреса в сети клуба.
 */
export function useCashierAddress(): string {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const [address, setAddress] = useState(local ? '' : location.host);

  useEffect(() => {
    if (!local) return;
    get<{ addresses: string[] }>('/network')
      .then((n) => setAddress(n.addresses.join(' или ')))
      .catch(() => {});
  }, [local]);

  return address || location.host;
}
