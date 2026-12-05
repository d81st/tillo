export interface TrustLevel {
  name: string;
  min: number;
}
export interface TrustPreset {
  label: string;
  points: number;
}
export interface TrustPart {
  key: string;
  label: string;
  unit: string;
  count: number;
  weight: number;
  points: number;
}
export interface CustomerTrust {
  on: boolean;
  points: number;
  manual: number;
  level: string;
  levelIndex: number;
  levels: TrustLevel[];
  nextLevel: string | null;
  toNext: number | null;
  debtMin: number;
  debtOpen: boolean;
  parts: TrustPart[];
  presets: TrustPreset[];
  entries: Array<{ id: number; delta: number; reason: string; createdAt: string; by: string | null }>;
}
export interface TrustRuleInfo {
  key: string;
  label: string;
  unit: string;
  hint?: string;
  weight: number;
  defaultWeight: number;
}
export interface TrustSettings {
  on: boolean;
  debtMin: number;
  levels: TrustLevel[];
  presets: TrustPreset[];
  weights: Record<string, number>;
  longSessionMin: number;
  offpeakFrom: number;
  offpeakTo: number;
  rules: TrustRuleInfo[];
  defaults: { levels: TrustLevel[]; presets: TrustPreset[] };
}
export interface TrustOverviewRow {
  id: number;
  name: string;
  phone: string | null;
  points: number;
  level: string;
  levelIndex: number;
  debtOpen: boolean;
  debt: number;
}
export interface TrustOverview {
  on: boolean;
  debtMin: number;
  total: number;
  below: number;
  debtorsBelow: number;
  byLevel: Array<{ name: string; count: number }>;
  rows: TrustOverviewRow[];
}
