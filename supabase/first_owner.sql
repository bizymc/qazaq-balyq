-- =====================================================================
-- Создание ПЕРВОГО владельца. Выполняется ОДИН раз после миграций.
-- 1) Supabase → Authentication → Users → Add user → Create new user
--    Email: owner@staff.qazaqbalyq.kz   (логин owner + домен из .env)
--    Password: ваш надёжный пароль, галочка «Auto Confirm User»
-- 2) Замените имя ниже на своё и нажмите Run.
-- =====================================================================
select public.bootstrap_owner('owner@staff.qazaqbalyq.kz', 'owner', 'Владелец');
