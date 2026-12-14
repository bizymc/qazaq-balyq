-- =====================================================================
-- Тесты сценариев 1–8 из технического задания.
-- Запуск локально: psql -v ON_ERROR_STOP=1 -f 00_supabase_shim.sql -f ../migrations/*.sql -f 01_scenarios.sql
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ---------- подготовка: пользователи и вспомогательные функции ----------
create schema qa;
grant usage on schema qa to authenticated, anon;
create function qa.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'ТЕСТ НЕ ПРОЙДЕН: %', msg; end if;
  raise notice 'OK: %', msg;
end $$;
create function qa.bal(p_loc smallint, p_name text) returns numeric language sql security definer as $$
  select coalesce((select b.qty from public.stock_balances b join public.products p on p.id = b.product_id
                    where b.location_id = p_loc and p.name = p_name), 0) $$;
create function qa.pid(p_name text) returns uuid language sql security definer as $$
  select id from public.products where name = p_name $$;
create function qa.transit(p_name text) returns numeric language sql security definer as $$
  select coalesce((select in_transit_qty from public.v_stock where product_name = p_name), 0) $$;
grant execute on all functions in schema qa to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'owner@qb.local'),
  ('00000000-0000-0000-0000-00000000000b', 'aidos@qb.local'),
  ('00000000-0000-0000-0000-00000000000c', 'dana@qb.local');
select public.bootstrap_owner('owner@qb.local', 'owner', 'Владелец');
insert into public.profiles (id, login, full_name, role) values
  ('00000000-0000-0000-0000-00000000000b', 'aidos', 'Айдос (повар)', 'worker'),
  ('00000000-0000-0000-0000-00000000000c', 'dana',  'Дана (повар)',  'worker');
set client_min_messages = notice;

-- ===================== ТЕСТ 1 — ПРИХОД =====================
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select public.set_current_location(1::smallint);
select public.op_receipt('10000000-0000-0000-0000-000000000001', 1::smallint, qa.pid('Сазан'), 20, 'kg', 1800, 'Рынок', 'Тест 1');
select qa.ok(qa.bal(1::smallint, 'Сазан') = 20, 'Тест 1: Navoi сазан = 20 кг после прихода');
-- повторная отправка той же формы (двойной клик) не удваивает приход
select public.op_receipt('10000000-0000-0000-0000-000000000001', 1::smallint, qa.pid('Сазан'), 20, 'kg', 1800, 'Рынок', 'Тест 1');
select qa.ok(qa.bal(1::smallint, 'Сазан') = 20, 'Тест 1: повторный запрос не создал второй приход');
-- граммы переводятся в кг
select public.set_current_location(2::smallint);
select public.op_receipt(gen_random_uuid(), 2::smallint, qa.pid('Судак'), 500, 'g', null, null, null);
select public.set_current_location(1::smallint);
select qa.ok(qa.bal(2::smallint, 'Судак') = 0.5, 'Единицы: 500 г = 0,5 кг');
do $$ begin
  perform public.op_receipt(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 1, 'l', null, null, null);
  raise exception 'должна была быть ошибка';
exception when others then
  perform qa.ok(sqlerrm like '%несовместимы%', 'Единицы: литры к кг не смешиваются');
end $$;

-- ===================== ТЕСТ 2 — ПЕРЕМЕЩЕНИЕ =====================
select public.transfer_send('20000000-0000-0000-0000-000000000001', 1::smallint, 2::smallint,
  jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'qty', 5, 'unit', 'kg')), 'Тест 2');
select qa.ok(qa.bal(1::smallint, 'Сазан') = 15, 'Тест 2: Navoi = 15 кг после отправки');
select qa.ok(qa.transit('Сазан') = 5,          'Тест 2: в пути 5 кг');
select qa.ok(qa.bal(2::smallint, 'Сазан') = 0,  'Тест 2: Esenjan ещё не получил');
select qa.ok((select network_qty from public.v_stock where product_name = 'Сазан') = 20, 'Тест 2: в сети всего 20 кг (15 + 5 в пути)');
-- приём на Esenjan другим сотрудником
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
select public.set_current_location(2::smallint);
select public.transfer_receive('20000000-0000-0000-0000-000000000002', t.id,
  (select jsonb_agg(jsonb_build_object('item_id', ti.id, 'qty_received', ti.qty_sent)) from public.transfer_items ti where ti.transfer_id = t.id), null)
  from public.transfers t where t.number = 1;
select qa.ok(qa.bal(1::smallint, 'Сазан') = 15, 'Тест 2: Navoi по-прежнему 15 кг');
select qa.ok(qa.bal(2::smallint, 'Сазан') = 5,  'Тест 2: Esenjan +5 кг');
select qa.ok(qa.transit('Сазан') = 0,           'Тест 2: в пути 0 кг');
select qa.ok((select status from public.transfers where number = 1) = 'received', 'Тест 2: статус «Получено»');
-- повторный приём того же перемещения не возможен
do $$ begin
  perform public.transfer_receive(gen_random_uuid(), (select id from public.transfers where number = 1),
    (select jsonb_agg(jsonb_build_object('item_id', id, 'qty_received', qty_sent)) from public.transfer_items), null);
  raise exception 'должна была быть ошибка';
exception when others then
  perform qa.ok(sqlerrm like '%уже обработано%', 'Тест 2: двойной приём заблокирован');
end $$;

-- ===================== ТЕСТ 3 — ЧАСТИЧНОЕ ПОЛУЧЕНИЕ =====================
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select public.transfer_send('30000000-0000-0000-0000-000000000001', 1::smallint, 2::smallint,
  jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'qty', 10, 'unit', 'kg')), 'Тест 3');
select qa.ok(qa.bal(1::smallint, 'Сазан') = 5, 'Тест 3: Navoi 15 − 10 = 5 кг');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
select public.transfer_receive('30000000-0000-0000-0000-000000000002', t.id,
  (select jsonb_agg(jsonb_build_object('item_id', ti.id, 'qty_received', 9)) from public.transfer_items ti where ti.transfer_id = t.id), 'Недовес')
  from public.transfers t where t.number = 2;
select qa.ok(qa.bal(2::smallint, 'Сазан') = 14, 'Тест 3: Esenjan 5 + 9 = 14 кг');
select qa.ok((select discrepancy from public.transfer_items ti join public.transfers t on t.id = ti.transfer_id where t.number = 2) = 1,
             'Тест 3: расхождение 1 кг зафиксировано');
select qa.ok((select status from public.transfers where number = 2) = 'partial', 'Тест 3: статус «Частично получено»');
select qa.ok(qa.transit('Сазан') = 0, 'Тест 3: в пути 0 — без двойного учёта');

-- ===================== ТЕСТ 4 — РАСХОД =====================
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select public.op_receipt(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 25, 'kg', null, null, null); -- Navoi = 30
select public.op_expense('40000000-0000-0000-0000-000000000001', 1::smallint, qa.pid('Сазан'), 3, 'kg', 'spoilage', 'Тест 4');
select qa.ok(qa.bal(1::smallint, 'Сазан') = 27, 'Тест 4: Navoi 30 − 3 = 27 кг');
do $$ begin
  perform public.op_expense(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 100, 'kg', 'writeoff', null);
  raise exception 'должна была быть ошибка';
exception when others then
  perform qa.ok(sqlerrm like 'Недостаточно остатка%', 'Тест 4: уход в минус запрещён');
end $$;
select qa.ok(qa.bal(1::smallint, 'Сазан') = 27, 'Тест 4: после ошибки остаток не изменился');

-- ===================== ТЕСТ 5 — ИНВЕНТАРИЗАЦИЯ =====================
do $$ begin
  perform public.inventory_confirm(gen_random_uuid(), 1::smallint,
    jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'actual_qty', 25)), null);
  raise exception 'должна была быть ошибка';
exception when others then
  perform qa.ok(sqlerrm like '%не разрешена%', 'Тест 5: повару без разрешения инвентаризация недоступна');
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select public.inventory_confirm('50000000-0000-0000-0000-000000000001', 1::smallint,
  jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'actual_qty', 25)), 'Тест 5');
select qa.ok((select expected_qty from public.inventory_items) = 27, 'Тест 5: расчётный остаток 27 кг');
select qa.ok((select diff from public.inventory_items) = -2,       'Тест 5: недостача 2 кг');
select qa.ok((select diff_pct from public.inventory_items) = -7.41, 'Тест 5: расхождение −7,41 %');
select qa.ok(qa.bal(1::smallint, 'Сазан') = 25, 'Тест 5: остаток приведён к факту 25 кг');
select qa.ok((select count(*) from public.stock_movements where movement = 'inventory_adjust') = 1,
             'Тест 5: создана отдельная корректирующая операция');
select qa.ok((select count(*) from public.stock_movements m join public.products p on p.id = m.product_id
              where p.name = 'Сазан' and m.location_id = 1) = 6, 'Тест 5: старые записи не удалены');

-- ===================== ТЕСТ 6 — СОТРУДНИК НА ДВУХ ТОЧКАХ =====================
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select public.set_current_location(2::smallint);
select public.op_expense(gen_random_uuid(), 2::smallint, qa.pid('Сазан'), 1, 'kg', 'cooking', 'Тест 6, работаю на Esenjan');
select qa.ok((select count(distinct location_id) from public.v_history where user_login = 'aidos') = 2,
             'Тест 6: история Айдоса показывает обе точки');
select qa.ok((select location_code from public.v_history where user_login = 'aidos' order by id desc limit 1) = 'ESENJAN',
             'Тест 6: последняя операция записана на Esenjan');

-- ===================== ТЕСТ 8 — БЕЗОПАСНОСТЬ =====================
do $$ begin
  update public.profiles set role = 'owner' where login = 'aidos';
  raise exception 'должна была быть ошибка';
exception when insufficient_privilege then perform qa.ok(true, 'Тест 8: повар не может сделать себя владельцем (UPDATE)');
end $$;
do $$ begin
  perform public.profile_update('00000000-0000-0000-0000-00000000000b', null, 'owner', true, true);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Недостаточно прав%', 'Тест 8: повар не может вызвать смену роли');
end $$;
do $$ begin
  delete from public.stock_movements;
  raise exception 'должна была быть ошибка';
exception when insufficient_privilege then perform qa.ok(true, 'Тест 8: повар не может удалить историю');
end $$;
do $$ begin
  update public.stock_balances set qty = 1000;
  raise exception 'должна была быть ошибка';
exception when insufficient_privilege then perform qa.ok(true, 'Тест 8: повар не может вручную поменять остаток');
end $$;
do $$ begin
  perform public._apply_movement(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 100, 'receipt', auth.uid());
  raise exception 'должна была быть ошибка';
exception when insufficient_privilege then perform qa.ok(true, 'Тест 8: внутренние функции закрыты');
end $$;
do $$ begin
  perform public.product_save(null, 'Новый продукт', 1, 'kg');
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Недостаточно прав%', 'Тест 8: повар не может менять каталог');
end $$;
-- анонимный пользователь ничего не видит
reset role; set role anon;
do $$ begin
  perform count(*) from public.stock_balances;
  raise exception 'должна была быть ошибка';
exception when insufficient_privilege then perform qa.ok(true, 'Тест 8: без входа данные недоступны');
end $$;
-- даже владелец/администратор БД не может переписать историю или остаток в обход операций
reset role;
do $$ begin
  update public.stock_movements set qty = 999;
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like '%нельзя изменять%', 'Тест 8: журнал неизменяем даже для администратора БД');
end $$;
do $$ begin
  update public.stock_balances set qty = 999;
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Остатки нельзя менять вручную%', 'Тест 8: остаток нельзя изменить вручную даже из панели');
end $$;
-- заблокированный сотрудник
update public.profiles set is_active = false where login = 'dana';
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
do $$ begin
  perform public.op_receipt(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 1, 'kg', null, null, null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Аккаунт заблокирован%', 'Тест 8: заблокированный не может работать');
end $$;
select qa.ok((select count(*) from public.products) = 0, 'Тест 8: заблокированный не видит каталог');
reset role;
update public.profiles set is_active = true where login = 'dana';

-- ===================== ОБРАБОТКА РЫБЫ =====================
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select public.product_save(null, 'Сазан очищенный', (select id from public.categories where name = 'Рыба'), 'kg', 'processed');
select public.op_receipt(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 10, 'kg', null, null, null); -- Navoi = 35
select public.processing_register(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 10, 8.5, qa.pid('Сазан очищенный'), 8, 'Очистка');
select qa.ok(qa.bal(1::smallint, 'Сазан') = 25, 'Обработка: сырьё списано (35 − 10)');
select qa.ok(qa.bal(1::smallint, 'Сазан очищенный') = 8, 'Обработка: получено 8 кг очищенного');
select qa.ok((select loss_qty from public.processings) = 2 and (select yield_pct from public.processings) = 80,
             'Обработка: потери 2 кг, выход 80 %');

-- ===================== ПРОДАЖИ И ДВОЙНОЕ СПИСАНИЕ =====================
-- пока рецептура не подтверждена — продажа ничего не списывает
select public.sale_register(gen_random_uuid(), 1::smallint,
  jsonb_build_array(jsonb_build_object('menu_item_id', (select id from public.menu_items where name = 'Сазан жареный 0,5 кг'), 'qty', 2)), null);
select qa.ok(qa.bal(1::smallint, 'Сазан') = 25, 'Продажа: черновая рецептура не списывает продукты');
-- владелец подтверждает рецептуры
select public.recipe_save(m.id, jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'qty', 500, 'unit', 'g')), true)
  from public.menu_items m where m.name = 'Сазан жареный 0,5 кг';
select public.recipe_save(m.id, jsonb_build_array(jsonb_build_object('product_id', qa.pid('Картофель'), 'qty', 0.4, 'unit', 'kg')), true)
  from public.menu_items m where m.name = 'Картофель по-деревенски 400 г';
select public.op_receipt(gen_random_uuid(), 1::smallint, qa.pid('Картофель'), 10, 'kg', null, null, null);
select public.sale_register(gen_random_uuid(), 1::smallint,
  jsonb_build_array(jsonb_build_object('menu_item_id', (select id from public.menu_items where name = 'Сазан жареный 0,5 кг'), 'qty', 2),
                    jsonb_build_object('menu_item_id', (select id from public.menu_items where name = 'Картофель по-деревенски 400 г'), 'qty', 3)), null);
select qa.ok(qa.bal(1::smallint, 'Сазан') = 24, 'Продажа: 2 × 0,5 кг сазана списано');
select qa.ok(qa.bal(1::smallint, 'Картофель') = 8.8, 'Продажа: 3 × 0,4 кг картофеля списано');
do $$ begin
  perform public.op_expense(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 1, 'kg', 'cooking', null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like '%двойному списанию%', 'Двойное списание: ручной расход «Приготовление» заблокирован');
end $$;
-- сет раскрывается: «Сет №1» = сазан 0,5 + судак 0,3 + картофель 0,4 (после подтверждения)
select public.recipe_save(m.id, jsonb_build_array(
   jsonb_build_object('product_id', qa.pid('Сазан'), 'qty', 0.5),
   jsonb_build_object('product_id', qa.pid('Судак'), 'qty', 0.3),
   jsonb_build_object('product_id', qa.pid('Картофель'), 'qty', 0.4)), true)
  from public.menu_items m where m.name like 'Сет №1%';
select public.op_receipt(gen_random_uuid(), 1::smallint, qa.pid('Судак'), 5, 'kg', null, null, null);
select public.sale_register(gen_random_uuid(), 1::smallint,
  jsonb_build_array(jsonb_build_object('menu_item_id', (select id from public.menu_items where name like 'Сет №1%'), 'qty', 1)), null);
select qa.ok(qa.bal(1::smallint, 'Сазан') = 23.5 and qa.bal(1::smallint, 'Судак') = 4.7 and qa.bal(1::smallint, 'Картофель') = 8.4,
             'Сет: продажа сета списала все ингредиенты');

-- ===================== ОТМЕНА ПЕРЕМЕЩЕНИЯ =====================
select public.transfer_send(gen_random_uuid(), 1::smallint, 2::smallint,
  jsonb_build_array(jsonb_build_object('product_id', qa.pid('Картофель'), 'qty', 2, 'unit', 'kg')), null);
select qa.ok(qa.bal(1::smallint, 'Картофель') = 6.4 and qa.transit('Картофель') = 2, 'Отмена: до отмены 6,4 кг + 2 кг в пути');
select public.transfer_cancel(gen_random_uuid(), (select id from public.transfers order by number desc limit 1), 'Ошибка ввода');
select qa.ok(qa.bal(1::smallint, 'Картофель') = 8.4 and qa.transit('Картофель') = 0, 'Отмена: товар вернулся на Navoi');

-- ===================== СВЕРКА: остаток = сумма движений =====================
reset role;
select qa.ok(not exists (
  select 1 from public.stock_balances b
   where b.qty <> coalesce((select sum(m.qty) from public.stock_movements m
                             where m.location_id = b.location_id and m.product_id = b.product_id), 0)),
  'Сверка: каждый остаток равен сумме движений по журналу');
select qa.ok((select count(*) from public.audit_log) > 0, 'Аудит: изменения справочников записаны');
