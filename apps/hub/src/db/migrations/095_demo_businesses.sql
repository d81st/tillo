-- 095: демо-бизнес для показа владельцам (учебник, глава 34). Отметка — в том, кто завёл бизнес: signup_source = 'demo'.
-- Удалить целиком можно только бизнес с этой отметкой; поставить её можно только при создании демо.
ALTER TABLE businesses DROP CONSTRAINT IF EXISTS businesses_signup_source_check;
ALTER TABLE businesses ADD CONSTRAINT businesses_signup_source_check CHECK (signup_source IN ('platform', 'self', 'owner', 'demo'));
