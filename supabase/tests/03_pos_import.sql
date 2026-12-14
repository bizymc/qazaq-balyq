-- Тесты загрузки отчёта кассы и этапа 2 (после 01_scenarios.sql)
\set ON_ERROR_STOP 1
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000d', 'mama@qb.local');
insert into public.profiles (id, login, full_name, role) values ('00000000-0000-0000-0000-00000000000d', 'mama', 'Мама', 'viewer');
create function qa.lines() returns jsonb language sql as $q$ select '[{"pos_name":"Сазан 1кг.","qty":18,"sum":107970},{"pos_name":"Посуда","qty":7,"sum":700},{"pos_name":"посуда","qty":24,"sum":2400},{"pos_name":"Хлеб 1","qty":17,"sum":5550},{"pos_name":"Сет №1 Рыбный дуэт","qty":2,"sum":12100}]'::jsonb $q$;
create function qa.open_short(p_loc smallint, p_name text) returns numeric language sql security definer as $q$
  select coalesce(sum(s.qty_open), 0) from public.stock_shortages s join public.products p on p.id = s.product_id
   where s.location_id = p_loc and p.name = p_name and s.status = 'open' $q$;
grant execute on function qa.lines(), qa.open_short(smallint, text) to authenticated;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select public.op_receipt(gen_random_uuid(), 2::smallint, qa.pid('Сазан'), 30, 'kg', null, null, null);
select public.recipe_save(m.id, jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'qty', 1, 'unit', 'kg')), true)
  from public.menu_items m where m.name = 'Сазан жареный 1 кг';

do $$ begin
  perform public.pos_import(2::smallint, '06.12.2026 11:01:42 - 07.12.2026 00:07:17', 128720, qa.lines(), 2::smallint);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Не сопоставлены позиции%', 'Касса: несопоставленные позиции блокируют загрузку'); end $$;
select qa.ok(jsonb_array_length(public.pos_preview(2::smallint, qa.lines()) -> 'unmapped') = 4, 'Касса: предпросмотр показывает 4 несопоставленных названия');
select public.pos_aliases_save(jsonb_build_array(
  jsonb_build_object('pos_name', 'Сазан 1кг.', 'menu_item_id', (select id from public.menu_items where name = 'Сазан жареный 1 кг')),
  jsonb_build_object('pos_name', 'Посуда', 'ignore', true),
  jsonb_build_object('pos_name', 'Хлеб 1', 'create', true, 'price', 326),
  jsonb_build_object('pos_name', 'Сет №1 Рыбный дуэт', 'menu_item_id', (select id from public.menu_items where name like 'Сет №1%'))));
select qa.ok((select count(*) from public.menu_items where name = 'Хлеб 1' and section = 'Из кассы') = 1, 'Касса: «Создать новое» добавило блюдо в меню');
select qa.ok(jsonb_array_length(public.pos_preview(2::smallint, qa.lines()) -> 'unmapped') = 0, 'Касса: «посуда» и «Посуда» распознаны как одно');
select qa.ok((select (e ->> 'need')::numeric from jsonb_array_elements(public.pos_preview(2::smallint, qa.lines()) -> 'needs') e where e ->> 'product_name' = 'Сазан') = 19,
  'Касса: сазан 18 × 1 кг + 2 сета × 0,5 кг = 19 кг');

-- защитные проверки
do $$ begin
  perform public.pos_import(2::smallint, '06.12.2026 11:01:42 - 07.12.2026 00:07:17', 653990, qa.lines(), 2::smallint);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like '%не совпадает с «Итого»%', 'Касса: расхождение суммы с «Итого» блокирует загрузку'); end $$;
do $$ begin
  perform public.pos_import(1::smallint, '06.12.2026 11:01:42 - 07.12.2026 00:07:17', 128720, qa.lines(), 2::smallint);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Отчёт кассы относится к точке Esenjan%', 'Касса: отчёт Esenjan нельзя провести на Navoi'); end $$;

-- нехватка больше не блокирует: продажа проводится, недостача — в минус-лист
select public.pos_import(2::smallint, '06.12.2026 11:01:42 - 07.12.2026 00:07:17', 128720, qa.lines(), 2::smallint);
select qa.ok(qa.bal(2::smallint, 'Сазан') = 24, 'Касса: Esenjan сазан 43 − 19 = 24 кг');
select qa.ok(qa.bal(2::smallint, 'Судак') = 0 and qa.open_short(2::smallint, 'Судак') = 0.1, 'Минус-лист: судак списан до 0, недостача 0,1 кг записана');
select qa.ok(qa.open_short(2::smallint, 'Картофель') = 0.8, 'Минус-лист: картофель 0,8 кг (на складе не было)');
select qa.ok((select business_date from public.operations where op_type = 'sale' order by created_at desc limit 1) = '2026-12-06',
  'Дата смены: продажа записана на 06.12.2026, а не на день загрузки');
-- приход гасит недостачу
select public.op_receipt(gen_random_uuid(), 2::smallint, qa.pid('Судак'), 2, 'kg', null, null, null);
select qa.ok(qa.bal(2::smallint, 'Судак') = 1.9 and qa.open_short(2::smallint, 'Судак') = 0, 'Минус-лист: приход 2 кг погасил недостачу, остаток 1,9 кг');
-- инвентаризация закрывает недостачу
select public.inventory_confirm(gen_random_uuid(), 2::smallint, jsonb_build_array(jsonb_build_object('product_id', qa.pid('Картофель'), 'actual_qty', 3)), null);
select qa.ok(qa.open_short(2::smallint, 'Картофель') = 0 and qa.bal(2::smallint, 'Картофель') = 3, 'Минус-лист: инвентаризация закрыла недостачу картофеля');

do $$ begin
  perform public.pos_import(2::smallint, '06.12.2026 11:01:42 - 07.12.2026 00:07:17', 128720, qa.lines(), 2::smallint);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Отчёт за этот период уже загружен%', 'Касса: повтор того же отчёта запрещён'); end $$;
do $$ begin
  perform public.pos_import(2::smallint, '06.12.2026 11:00:00 - 06.12.2026 15:00:00', 128720, qa.lines(), 2::smallint);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Отчёт за этот период уже загружен%', 'Касса: промежуточный X-отчёт за ту же смену не спишется второй раз'); end $$;
select qa.ok(qa.bal(2::smallint, 'Сазан') = 24, 'Касса: после повторов остаток не изменился');

-- роль «Семья» (мама): может загрузить отчёт, но не может делать операции склада
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false);
select public.pos_import(2::smallint, '07.12.2026 11:00:00 - 07.12.2026 23:00:00', 107970, '[{"pos_name":"Сазан 1кг.","qty":18,"sum":107970}]'::jsonb, 2::smallint);
select qa.ok(qa.bal(2::smallint, 'Сазан') = 6, 'Семья: мама загрузила отчёт за 07.12 (24 − 18 = 6 кг)');
do $$ begin
  perform public.transfer_send(gen_random_uuid(), 1::smallint, 2::smallint, jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'qty', 1, 'unit', 'kg')), null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Недостаточно прав%', 'Семья: мама не может сделать перемещение'); end $$;
do $$ begin
  perform public.op_receipt(gen_random_uuid(), 1::smallint, qa.pid('Сазан'), 1, 'kg', null, null, null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Недостаточно прав%', 'Семья: мама не может сделать приход'); end $$;

-- сотрудник: только своя точка, ручные продажи запрещены, отмена своей операции за 15 минут
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select public.set_current_location(1::smallint);
do $$ begin
  perform public.op_receipt(gen_random_uuid(), 2::smallint, qa.pid('Сазан'), 1, 'kg', null, null, null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Вы сейчас работаете на точке Navoi%', 'Сотрудник: нельзя провести приход на чужую точку'); end $$;
do $$ begin
  perform public.pos_import(1::smallint, '08.12.2026 11:00:00 - 08.12.2026 23:00:00', 0, '[{"pos_name":"Сазан 1кг.","qty":1,"sum":0}]'::jsonb, null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Недостаточно прав%', 'Сотрудник: не может загружать отчёт кассы'); end $$;
do $$ begin
  perform public.sale_register(gen_random_uuid(), 1::smallint, jsonb_build_array(jsonb_build_object('menu_item_id', (select id from public.menu_items where name = 'Сазан жареный 1 кг'), 'qty', 1)), null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Продажи вносятся через отчёт кассы%', 'Сотрудник: ручной ввод продаж запрещён'); end $$;
select public.op_receipt('70000000-0000-0000-0000-000000000001', 1::smallint, qa.pid('Сом'), 12, 'kg', null, null, 'ошибся');
select qa.ok(qa.bal(1::smallint, 'Сом') = 12, 'Отмена: до отмены сом 12 кг');
select public.op_reverse(gen_random_uuid(), (select id from public.operations where client_request_id = '70000000-0000-0000-0000-000000000001'), null);
select qa.ok(qa.bal(1::smallint, 'Сом') = 0, 'Отмена: ошибочный приход отменён обратной операцией');
select qa.ok((select is_reversed from public.v_history where comment = 'ошибся' limit 1), 'Отмена: в истории исходная операция помечена отменённой, запись не удалена');
do $$ begin
  perform public.op_reverse(gen_random_uuid(), (select id from public.operations where client_request_id = '70000000-0000-0000-0000-000000000001'), null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Эта операция уже отменена%', 'Отмена: повторно отменить нельзя'); end $$;
-- чужую операцию повар отменить не может
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
select public.set_current_location(1::smallint);
do $$ begin
  perform public.op_reverse(gen_random_uuid(), (select o.id from public.operations o where o.op_type = 'receipt' and o.user_id = '00000000-0000-0000-0000-00000000000b' and o.reversal_of is null
    and not exists (select 1 from public.operations r where r.reversal_of = o.id) order by created_at limit 1), null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Отменить можно только свою операцию%', 'Отмена: повар не может отменить чужую операцию'); end $$;
-- своё перемещение принять нельзя
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select public.transfer_send(gen_random_uuid(), 1::smallint, 2::smallint, jsonb_build_array(jsonb_build_object('product_id', qa.pid('Сазан'), 'qty', 1, 'unit', 'kg')), null);
do $$ begin
  perform public.transfer_receive(gen_random_uuid(), (select id from public.transfers order by number desc limit 1),
    (select jsonb_agg(jsonb_build_object('item_id', ti.id, 'qty_received', ti.qty_sent)) from public.transfer_items ti where ti.transfer_id = (select id from public.transfers order by number desc limit 1)), null);
  raise exception 'должна была быть ошибка';
exception when others then perform qa.ok(sqlerrm like 'Нельзя принять своё же перемещение%', 'Перемещение: отправитель не может принять своё же'); end $$;

reset role;
select qa.ok(not exists (select 1 from public.stock_balances b where b.qty <> coalesce((select sum(m.qty) from public.stock_movements m where m.location_id = b.location_id and m.product_id = b.product_id), 0)),
  'Сверка: каждый остаток равен сумме журнала (с минус-листом и отменами)');
