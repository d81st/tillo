-- 099: товар в визите салона, оплаченном подарочным сертификатом целиком. Визит такой способ знал, а продажа — нет: расчёт падал,
-- и закрыть визит было нельзя (учебник, глава 62).
ALTER TABLE sales DROP CONSTRAINT IF EXISTS sales_payment_method_check;
ALTER TABLE sales ADD CONSTRAINT sales_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'debt', 'mixed', 'membership', 'online', 'certificate'));
