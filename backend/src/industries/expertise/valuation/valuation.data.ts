/**
 * Малые справочники, общие для сервера и экрана: таблица УТС (приложение 13 MBS-15), материалы по умолчанию, части автомобиля
 * и виды повреждений. Импортируются как JSON — сборщики и сервера, и экрана кладут их внутрь. Сборник норм времени (полмегабайта)
 * и его перевод — в `valuation.server.ts`, на экран не попадают.
 */
import tqy from './data/tqy-coefficients.json' with { type: 'json' };
import materials from './data/materials.json' with { type: 'json' };
import vehicleTerms from './data/vehicle-parts.json' with { type: 'json' };
import type { DefaultMaterial, TqyTable, VehicleTerm } from './valuation.types.js';

export const tqyTable = (): TqyTable => tqy as unknown as TqyTable;
export const defaultMaterials = (): { source: string; materials: DefaultMaterial[] } => materials as unknown as { source: string; materials: DefaultMaterial[] };
/** Части автомобиля и виды повреждений (акт осмотра, подсказки запчастей). */
export const vehicleParts = (): { source: string; parts: VehicleTerm[]; damages: VehicleTerm[] } => vehicleTerms as unknown as { source: string; parts: VehicleTerm[]; damages: VehicleTerm[] };
