import type { Db } from '../../core/lib/db.js';
import { countFiles, countImagesMany, filesEnabled } from '../../core/files/index.js';
import { fillDetails, missingFields, type Missing } from './valuation/index.js';

/** Что не заполнено в деле: данные дела + заключение + фото (если хранилище файлов подключено) */
export async function caseMissing(db: Db, id: number): Promise<Missing[]> {
  const { rows } = await db.query<{
    number: string;
    received_on: string;
    car_model: string;
    car_year: number | null;
    plate: string;
    vin: string;
    mileage: number | null;
    owner_name: string;
    expert_id: number | null;
    details: Parameters<typeof fillDetails>[0];
  }>("SELECT number, to_char(received_on, 'YYYY-MM-DD') AS received_on, car_model, car_year, plate, vin, mileage, owner_name, signer_id AS expert_id, details FROM expertise_cases WHERE id = $1", [id]);
  const r = rows[0];
  if (!r) return [];
  const photos = filesEnabled() ? await countFiles(db, 'expertise_case', id, true) : null;
  return missingFields(
    { number: r.number, receivedOn: r.received_on, carModel: r.car_model, carYear: r.car_year, plate: r.plate, vin: r.vin, mileage: r.mileage, ownerName: r.owner_name, expertId: r.expert_id },
    fillDetails(r.details),
    photos,
  );
}


/**
 * Сколько пунктов не заполнено — для списка дел, одним пакетом на все дела списка (не по запросу на дело).
 * Вызывающий передаёт только дела в работе: у выданных и отменённых заполнять уже нечего.
 */
export async function missingCounts(db: Db, ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const { rows } = await db.query<{
    id: number;
    number: string;
    received_on: string;
    car_model: string;
    car_year: number | null;
    plate: string;
    vin: string;
    mileage: number | null;
    owner_name: string;
    expert_id: number | null;
    details: Parameters<typeof fillDetails>[0];
  }>(
    "SELECT id, number, to_char(received_on, 'YYYY-MM-DD') AS received_on, car_model, car_year, plate, vin, mileage, owner_name, signer_id AS expert_id, details FROM expertise_cases WHERE id = ANY($1::int[])",
    [ids],
  );
  const photos = filesEnabled() ? await countImagesMany(db, 'expertise_case', ids) : null;
  for (const r of rows) {
    const missing = missingFields(
      { number: r.number, receivedOn: r.received_on, carModel: r.car_model, carYear: r.car_year, plate: r.plate, vin: r.vin, mileage: r.mileage, ownerName: r.owner_name, expertId: r.expert_id },
      fillDetails(r.details),
      photos ? (photos.get(r.id) ?? 0) : null,
    );
    out.set(r.id, missing.length);
  }
  return out;
}
