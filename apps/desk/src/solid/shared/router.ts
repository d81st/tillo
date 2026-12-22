import { useShell, type ShellLocation } from '../shell';

/** Переход на другой адрес сайта */
export function useNavigate(): (to: string, opts?: { replace?: boolean; state?: unknown }) => void {
  return useShell().navigate;
}

/** Текущий адрес — живой */
export function useLocation(): () => ShellLocation {
  return useShell().location;
}
