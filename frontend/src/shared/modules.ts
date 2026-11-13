import { MODULE_REQUIRES, PERM_MODULE as permModule } from '@catalog';
import type { ModuleKey, Permission } from './types';

export { ALWAYS_ON, DIRECTIONS, MODULE_LABELS, MODULE_REQUIRES, allowedDirections, needsOwnBusiness } from '@catalog';

/** Права, которые действуют только при включённом модуле */
export const PERM_MODULE = permModule as Partial<Record<Permission, ModuleKey>>;

/** Включить модуль — и всё, что ему нужно (по цепочке) */
export function withRequirements(mods: ModuleKey[], m: ModuleKey): ModuleKey[] {
  const out = new Set([...mods, m]);
  const stack = [m];
  while (stack.length) {
    for (const r of MODULE_REQUIRES[stack.pop()!] ?? []) {
      if (!out.has(r)) {
        out.add(r);
        stack.push(r);
      }
    }
  }
  return [...out];
}

/** Какие включённые модули перестанут работать, если выключить m (по цепочке) */
export function dependentsOf(mods: ModuleKey[], m: ModuleKey): ModuleKey[] {
  const off = new Set<ModuleKey>([m]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const x of mods) {
      if (!off.has(x) && (MODULE_REQUIRES[x] ?? []).some((r) => off.has(r))) {
        off.add(x);
        changed = true;
      }
    }
  }
  off.delete(m);
  return mods.filter((x) => off.has(x));
}
