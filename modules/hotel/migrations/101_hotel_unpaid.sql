-- Гостиница: оплату выезда отменили — гость уехал, а счёт снова ждёт оплаты (учебник, глава 68).
-- Не «живёт» (in_house): номер уже убирают или в нём другие гости, и трогать его нельзя
ALTER TABLE hotel_stays DROP CONSTRAINT IF EXISTS hotel_stays_status_check;
ALTER TABLE hotel_stays ADD CONSTRAINT hotel_stays_status_check
  CHECK (status IN ('booked', 'in_house', 'unpaid', 'checked_out', 'cancelled', 'no_show'));
