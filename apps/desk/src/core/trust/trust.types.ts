export interface TrustLevel {
  name: string;
  min: number;
}
export interface TrustPreset {
  label: string;
  points: number;
}
interface TrustRuleInfo {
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
