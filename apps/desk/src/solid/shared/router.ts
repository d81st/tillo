import { useShell, type ShellLocation } from '../shell';

/** Переход на другой адрес сайта (как useNavigate у react-router) */
export function useNavigate(): (to: string, opts?: { replace?: boolean; state?: unknown }) => void {
  return useShell().navigate;
}

/** Текущий адрес — живой (как useLocation у react-router) */
export function useLocation(): () => ShellLocation {
  return useShell().location;
}
