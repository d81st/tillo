-- Функция правил доступа группы получает фиксированный search_path (как остальные функции RLS):
-- её нельзя «подменить» одноимённой таблицей или функцией из другой схемы. Совет безопасности Supabase.
ALTER FUNCTION public.app_group_share(TEXT) SET search_path = public, pg_temp;
