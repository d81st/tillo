import type { DemoScenario } from './demo.types.js';

const scenarios = new Map<string, DemoScenario>();

/** Сценарии демо отраслей подключаются в src/modules.ts — ядро их не знает */
export function registerDemoScenario(s: DemoScenario): void {
  scenarios.set(s.kind, s);
}

export function demoScenario(kind: string): DemoScenario | undefined {
  return scenarios.get(kind);
}

export function demoScenarios(): DemoScenario[] {
  return [...scenarios.values()];
}
