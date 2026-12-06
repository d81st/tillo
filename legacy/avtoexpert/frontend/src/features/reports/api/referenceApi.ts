import apiClient from '@/shared/api/client';
import type { TqyTable } from '../lib/tqy';
import type { CarClass } from '../lib/valuation';
import type { NormColumn, NormKind } from '../lib/works';
import type { Material } from '../types';

/** Пункт сборника норм с нормо-часами для выбранной колонки. */
export interface NormItem {
  n: number;
  section: string;
  group: string;
  part: string;
  operation: string;
  kind: NormKind;
  /** Заголовок по-узбекски — так работа попадает в документ. */
  title_uz?: string;
  hours: number;
}

interface NormColumnChoice {
  column: NormColumn;
  label: string;
  /** Нормы взяты у модели-аналога по классу. */
  byAnalog: boolean;
}

export interface NormsResponse {
  column: NormColumn | null;
  label: string | null;
  byAnalog: boolean;
  /** Колонка выбрана экспертом вручную. */
  manual: boolean;
  /** Колонка, подобранная по модели и классу. */
  suggested: NormColumnChoice | null;
  source: string;
  items: NormItem[];
}

/** Справочники сервера (`/api/reference`). */
let materialsRequest: ReturnType<typeof apiClient.get<{ materials: Material[] }>> | null = null;

/** Часть автомобиля или вид повреждения: узбекский текст и русская подсказка. */
export interface VehicleTerm {
  uz: string;
  ru: string;
  zone?: string;
}

export interface VehicleParts {
  parts: VehicleTerm[];
  damages: VehicleTerm[];
}

let vehiclePartsRequest: Promise<VehicleParts> | null = null;

export const referenceService = {
  /** Части автомобиля и виды повреждений (справочник не меняется — один запрос). */
  getVehicleParts(): Promise<VehicleParts> {
    vehiclePartsRequest ??= apiClient
      .get<VehicleParts>('/reference/vehicle-parts', { background: true })
      .then((r) => r.data);
    vehiclePartsRequest.catch(() => {
      vehiclePartsRequest = null;
    });
    return vehiclePartsRequest;
  },

  /** Коэффициенты УТС, MBS-15 приложение 13, таблица 1. */
  async getTqyTable(): Promise<TqyTable> {
    const response = await apiClient.get<TqyTable>('/reference/tqy');
    return response.data;
  },

  /** Нормы времени для модели (или вручную выбранной колонки сборника). */
  async getNorms(params: {
    model?: string;
    carClass?: CarClass;
    column?: NormColumn | null;
  }): Promise<NormsResponse> {
    const response = await apiClient.get<NormsResponse>('/reference/norms', {
      params: {
        model: params.model || undefined,
        carClass: params.carClass || undefined,
        column: params.column || undefined,
      },
    });
    return response.data;
  },

  /** Стандартный набор материалов с ценами по умолчанию (справочник не меняется: один запрос). */
  async getDefaultMaterials(): Promise<Material[]> {
    materialsRequest ??= apiClient.get<{ materials: Material[] }>('/reference/materials');
    const response = await materialsRequest.catch((error: unknown) => {
      materialsRequest = null;
      throw error;
    });
    return response.data.materials.map((m) => ({
      name: m.name,
      qty: Number(m.qty) || 1,
      unit: m.unit ?? '',
      price: Number(m.price) || 0,
    }));
  },
};
