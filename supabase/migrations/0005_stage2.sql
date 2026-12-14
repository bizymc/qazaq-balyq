-- =====================================================================
-- Миграция 0005 (этап 2): минус-лист вместо блокировки продаж, дата смены,
-- роль «Семья», операции только на своей точке, отмена ошибочной операции,
-- проверки при приёме и отмене перемещений.
-- =====================================================================

-- ---------- новые значения перечислений ----------
alter type public.app_role add value if not exists 'viewer';               -- семья: просмотр + отчёт кассы
alter type public.movement_type add value if not exists 'shortage_settle'; -- погашение недостачи по продажам
alter type public.movement_type add value if not exists 'reversal';        -- отмена ошибочной операции

-- ---------- дата бизнес-дня (смены) ----------
alter table public.operations add column if not exists business_date date not null
  default coalesce(nullif(current_setting('app.business_date', true), '')::date, (now() at time zone 'Asia/Almaty')::date);
alter table public.operations add column if not exists reversal_of uuid references public.operations (id);
create unique index if not exists operations_reversal_once on public.operations (reversal_of) where reversal_of is not null;
create index if not exists operations_bdate_idx on public.operations (business_date);

alter table public.operations drop constraint if exists operations_op_type_check;
alter table public.operations add constraint operations_op_type_check check (op_type in
  ('initial','receipt','expense','transfer_send','transfer_receive','transfer_cancel','inventory','sale','processing','reversal'));

-- в operations можно один раз дописать ссылку на документ или на отменённую операцию
create or replace function public.trg_operations_guard() returns trigger
language plpgsql as $$
declare k text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Записи журнала нельзя удалять. Исправления — только корректирующей операцией.';
  end if;
  if (to_jsonb(new) - array['transfer_id','inventory_id','sale_id','processing_id','reversal_of'])
       <> (to_jsonb(old) - array['transfer_id','inventory_id','sale_id','processing_id','reversal_of']) then
    raise exception 'Записи журнала нельзя изменять. Исправления — только корректирующей операцией.';
  end if;
  foreach k in array array['transfer_id','inventory_id','sale_id','processing_id','reversal_of'] loop
    if (to_jsonb(old) ->> k) is not null and (to_jsonb(new) ->> k) is distinct from (to_jsonb(old) ->> k) then
      raise exception 'Записи журнала нельзя изменять.';
    end if;
  end loop;
  return new;
end $$;

-- ---------- минус-лист: продано больше, чем числилось на складе ----------
create table if not exists public.stock_shortages (
  id            uuid primary key default gen_random_uuid(),
  location_id   smallint not null references public.locations (id),
  product_id    uuid not null references public.products (id),
  qty_initial   numeric(14, 3) not null check (qty_initial > 0),
  qty_open      numeric(14, 3) not null check (qty_open >= 0),
  status        text not null default 'open' check (status in ('open', 'settled', 'resolved')),
  operation_id  uuid not null references public.operations (id),
  business_date date not null,
  created_at    timestamptz not null default now(),
  closed_at     timestamptz
);
create index if not exists shortages_open_idx on public.stock_shortages (location_id, product_id) where status = 'open';
alter table public.stock_shortages enable row level security;
create policy read_active on public.stock_shortages for select to authenticated using (public.app_is_active());
revoke all on public.stock_shortages from anon, authenticated;
grant select on public.stock_shortages to authenticated;

-- ---------- регистрация операции: работник — только на своей текущей точке ----------
create or replace function public._begin_op(
  p_request_id uuid, p_type text, p_location smallint, p_user uuid,
  p_reason public.expense_reason default null, p_supplier text default null,
  p_comment text default null, out op_id uuid, out is_new boolean)
language plpgsql security definer set search_path = public as $$
declare v public.profiles;
begin
  if p_request_id is null then raise exception 'Не передан идентификатор запроса'; end if;
  if not exists (select 1 from public.locations where id = p_location) then
    raise exception 'Неизвестная торговая точка';
  end if;
  select * into v from public.profiles where id = p_user;
  if v.role = 'worker' and v.current_location_id is distinct from p_location then
    raise exception 'Вы сейчас работаете на точке %. Операция для % — сначала смените точку вверху экрана.',
      coalesce((select name from public.locations where id = v.current_location_id), '—'),
      (select name from public.locations where id = p_location);
  end if;
  insert into public.operations (client_request_id, op_type, location_id, user_id, reason, supplier, comment)
  values (p_request_id, p_type, p_location, p_user, p_reason, nullif(btrim(p_supplier), ''), nullif(btrim(p_comment), ''))
  on conflict (client_request_id) do nothing
  returning id into op_id;
  if op_id is null then
    select id into op_id from public.operations where client_request_id = p_request_id;
    is_new := false;
  else
    is_new := true;
  end if;
end $$;

-- ---------- изменение остатка + автоматическое погашение минус-листа при поступлении ----------
create or replace function public._apply_movement(
  p_op uuid, p_location smallint, p_product uuid, p_delta numeric,
  p_type public.movement_type, p_user uuid,
  p_entered_qty numeric default null, p_entered_unit text default null,
  p_price numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_cur numeric; v_name text; v_unit text; v_loc text; s record; v_take numeric;
begin
  if p_delta = 0 then return; end if;
  perform set_config('app.balance_write', 'on', true);

  insert into public.stock_balances (location_id, product_id, qty)
  values (p_location, p_product, 0)
  on conflict (location_id, product_id) do nothing;

  select qty into v_cur from public.stock_balances
   where location_id = p_location and product_id = p_product for update;

  if v_cur + p_delta < 0 then
    select p.name, u.name into v_name, v_unit from public.products p
      join public.units u on u.code = p.unit_code where p.id = p_product;
    select name into v_loc from public.locations where id = p_location;
    raise exception 'Недостаточно остатка: «%» на точке %: есть % %, требуется % %',
      v_name, v_loc, v_cur, v_unit, abs(p_delta), v_unit
      using errcode = 'P0001';
  end if;

  update public.stock_balances set qty = qty + p_delta, updated_at = now()
   where location_id = p_location and product_id = p_product;

  insert into public.stock_movements
    (operation_id, location_id, product_id, movement, qty, entered_qty, entered_unit, unit_price, user_id)
  values (p_op, p_location, p_product, p_type, p_delta, p_entered_qty, p_entered_unit, p_price, p_user);

  -- поступление товара сначала гасит открытые недостачи по продажам (минус-лист)
  if p_delta > 0 and p_type::text not in ('inventory_adjust', 'shortage_settle', 'reversal') then
    for s in select * from public.stock_shortages
              where location_id = p_location and product_id = p_product and status = 'open'
              order by created_at for update loop
      select qty into v_cur from public.stock_balances where location_id = p_location and product_id = p_product;
      exit when v_cur <= 0;
      v_take := least(s.qty_open, v_cur);
      update public.stock_balances set qty = qty - v_take, updated_at = now()
       where location_id = p_location and product_id = p_product;
      insert into public.stock_movements (operation_id, location_id, product_id, movement, qty, user_id)
      values (p_op, p_location, p_product, 'shortage_settle', -v_take, p_user);
      update public.stock_shortages
         set qty_open = qty_open - v_take,
             status = case when qty_open - v_take <= 0 then 'settled' else 'open' end,
             closed_at = case when qty_open - v_take <= 0 then now() end
       where id = s.id;
    end loop;
  end if;

  perform set_config('app.balance_write', 'off', true);
end $$;

-- инвентаризация закрывает минус-лист по пересчитанным продуктам (факт уже учтён)
create or replace function public.trg_inventory_resolves_shortages() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.stock_shortages s set status = 'resolved', closed_at = now()
    from public.inventories i
   where i.id = new.inventory_id and s.location_id = i.location_id
     and s.product_id = new.product_id and s.status = 'open';
  return new;
end $$;
drop trigger if exists inventory_resolves_shortages on public.inventory_items;
create trigger inventory_resolves_shortages after insert on public.inventory_items
  for each row execute function public.trg_inventory_resolves_shortages();

-- ---------- продажа: никогда не блокируется нехваткой; ручной ввод — только владелец ----------
create or replace function public.sale_register(
  p_request_id uuid, p_location smallint, p_items jsonb, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.profiles; o record; v_sale uuid; r record; v_skipped jsonb; v_cur numeric; v_take numeric;
  v_short jsonb := '[]'::jsonb; v_bdate date;
begin
  v := public._require(array['owner','manager','worker','viewer']::public.app_role[]);
  if coalesce(current_setting('app.via_pos', true), 'off') <> 'on' and v.role <> 'owner' then
    raise exception 'Продажи вносятся через отчёт кассы. Ручной ввод доступен только владельцу.' using errcode = '42501';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Добавьте хотя бы одну позицию меню';
  end if;

  select * into o from public._begin_op(p_request_id, 'sale', p_location, v.id, null, null, p_comment);
  if not o.is_new then
    select sale_id into v_sale from public.operations where id = o.op_id;
    return jsonb_build_object('sale_id', v_sale, 'repeated', true);
  end if;
  select business_date into v_bdate from public.operations where id = o.op_id;

  insert into public.sales (location_id, created_by, comment)
  values (p_location, v.id, nullif(btrim(p_comment), '')) returning id into v_sale;
  update public.operations set sale_id = v_sale where id = o.op_id;

  insert into public.sale_items (sale_id, menu_item_id, qty, price)
  select v_sale, (e ->> 'menu_item_id')::uuid, (e ->> 'qty')::numeric, m.price
    from jsonb_array_elements(p_items) e
    join public.menu_items m on m.id = (e ->> 'menu_item_id')::uuid and not m.is_archived;
  if (select count(*) from public.sale_items where sale_id = v_sale) <> jsonb_array_length(p_items) then
    raise exception 'Позиция меню не найдена или в архиве';
  end if;

  v_skipped := public._sale_unwritten(p_items);

  for r in select n.product_id, n.need from public._sale_need(p_items) n order by n.product_id loop
    continue when r.need <= 0;
    perform set_config('app.balance_write', 'on', true);
    insert into public.stock_balances (location_id, product_id, qty) values (p_location, r.product_id, 0)
      on conflict do nothing;
    perform set_config('app.balance_write', 'off', true);
    select qty into v_cur from public.stock_balances
     where location_id = p_location and product_id = r.product_id for update;
    v_take := least(r.need, v_cur);
    if v_take > 0 then
      perform public._apply_movement(o.op_id, p_location, r.product_id, -v_take, 'sale', v.id, r.need, null);
    end if;
    if r.need - v_take > 0 then
      insert into public.stock_shortages (location_id, product_id, qty_initial, qty_open, operation_id, business_date)
      values (p_location, r.product_id, r.need - v_take, r.need - v_take, o.op_id, v_bdate);
      v_short := v_short || jsonb_build_object('product', (select name from public.products where id = r.product_id),
                                               'qty', r.need - v_take);
    end if;
  end loop;

  return jsonb_build_object('sale_id', v_sale, 'not_written_off', v_skipped, 'shortages', v_short);
end $$;

-- ---------- отмена ошибочного прихода или расхода ----------
-- сотрудник: свою операцию в течение 15 минут; владелец и менеджер: любую
create or replace function public.op_reverse(p_request_id uuid, p_operation uuid, p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.profiles; t public.operations; v_id uuid; m record;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  select * into t from public.operations where id = p_operation for update;
  if t.id is null then raise exception 'Операция не найдена'; end if;
  if t.op_type not in ('receipt', 'expense', 'initial') then
    raise exception 'Отменить можно только приход, расход или начальный остаток. Перемещение отменяется в разделе «Перемещение».';
  end if;
  if exists (select 1 from public.operations where reversal_of = t.id) then
    raise exception 'Эта операция уже отменена';
  end if;
  if v.role = 'worker' and (t.user_id <> v.id or t.created_at < now() - interval '15 minutes') then
    raise exception 'Отменить можно только свою операцию в течение 15 минут. Обратитесь к владельцу.';
  end if;
  if exists (select 1 from public.stock_movements where operation_id = t.id and movement::text = 'shortage_settle') then
    raise exception 'Этот приход уже погасил недостачу по продажам — исправьте остаток через инвентаризацию.';
  end if;

  -- отмена записывается на точку исходной операции; проверку «своей точки» для отмены не применяем
  insert into public.operations (client_request_id, op_type, location_id, user_id, comment, business_date, reversal_of)
  values (p_request_id, 'reversal', t.location_id, v.id,
          coalesce(nullif(btrim(p_comment), ''), 'Отмена ошибочной операции'), t.business_date, t.id)
  on conflict (client_request_id) do nothing
  returning id into v_id;
  if v_id is null then return (select id from public.operations where client_request_id = p_request_id); end if;

  for m in select * from public.stock_movements where operation_id = t.id order by id loop
    perform public._apply_movement(v_id, m.location_id, m.product_id, -m.qty, 'reversal', v.id, m.entered_qty, m.entered_unit);
  end loop;
  return v_id;
end $$;

-- ---------- перемещения: проверки на сервере ----------
create or replace function public.transfer_receive(
  p_request_id uuid, p_transfer uuid, p_items jsonb, p_comment text default null)
returns public.transfer_status language plpgsql security definer set search_path = public as $$
declare
  v public.profiles; o record; t public.transfers; ti public.transfer_items;
  v_recv numeric; v_partial boolean := false; v_status public.transfer_status;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  select * into t from public.transfers where id = p_transfer for update;
  if t.id is null then raise exception 'Перемещение не найдено'; end if;
  if v.role <> 'owner' and t.created_by = v.id then
    raise exception 'Нельзя принять своё же перемещение — его принимает сотрудник точки %', (select name from public.locations where id = t.to_location_id);
  end if;

  select * into o from public._begin_op(p_request_id, 'transfer_receive', t.to_location_id, v.id, null, null, p_comment);
  if not o.is_new then return t.status; end if;

  if t.status not in ('sent', 'in_transit') then
    raise exception 'Перемещение уже обработано (статус: %)', t.status;
  end if;
  update public.operations set transfer_id = t.id where id = o.op_id;

  for ti in select * from public.transfer_items where transfer_id = t.id loop
    select (e ->> 'qty_received')::numeric into v_recv
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
     where (e ->> 'item_id')::uuid = ti.id;
    if v_recv is null then
      raise exception 'Укажите фактически принятое количество по каждой позиции';
    end if;
    v_recv := round(v_recv, 3);
    if v_recv < 0 then raise exception 'Принятое количество не может быть отрицательным'; end if;
    if v_recv > ti.qty_sent then
      raise exception 'Принято больше, чем отправлено (% > %). Излишек оформите отдельным приходом.', v_recv, ti.qty_sent;
    end if;
    if v_recv < ti.qty_sent then v_partial := true; end if;
    update public.transfer_items set qty_received = v_recv where id = ti.id;
    if v_recv > 0 then
      perform public._apply_movement(o.op_id, t.to_location_id, ti.product_id, v_recv, 'transfer_in', v.id, v_recv, null);
    end if;
  end loop;

  v_status := case when v_partial then 'partial'::public.transfer_status else 'received'::public.transfer_status end;
  update public.transfers
     set status = v_status, received_by = v.id, received_at = now(),
         receive_comment = nullif(btrim(p_comment), '')
   where id = t.id;
  return v_status;
end $$;

create or replace function public.transfer_cancel(p_request_id uuid, p_transfer uuid, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
declare v public.profiles; v_id uuid; t public.transfers; ti public.transfer_items;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  select * into t from public.transfers where id = p_transfer for update;
  if t.id is null then raise exception 'Перемещение не найдено'; end if;
  if v.role = 'worker' and (t.created_by <> v.id or t.created_at < now() - interval '30 minutes') then
    raise exception 'Сотрудник может отменить только своё перемещение в течение 30 минут. Обратитесь к владельцу.';
  end if;
  if coalesce(btrim(p_comment), '') = '' then raise exception 'Укажите причину отмены'; end if;
  if t.status not in ('sent', 'in_transit') then
    raise exception 'Отменить можно только перемещение «В пути» (сейчас: %)', t.status;
  end if;

  -- возврат записывается на точку отправителя, проверку «своей точки» обходим для отправителя
  insert into public.operations (client_request_id, op_type, location_id, user_id, comment, transfer_id)
  values (p_request_id, 'transfer_cancel', t.from_location_id, v.id, nullif(btrim(p_comment), ''), t.id)
  on conflict (client_request_id) do nothing returning id into v_id;
  if v_id is null then return; end if;

  for ti in select * from public.transfer_items where transfer_id = t.id loop
    perform public._apply_movement(v_id, t.from_location_id, ti.product_id, ti.qty_sent, 'transfer_cancel', v.id, ti.qty_sent, null);
  end loop;
  update public.transfers set status = 'cancelled', cancelled_by = v.id, cancelled_at = now() where id = t.id;
end $$;

-- выбор точки доступен и роли «Семья»
create or replace function public.set_current_location(p_location smallint)
returns void language plpgsql security definer set search_path = public as $$
declare v public.profiles;
begin
  v := public._require(array['owner','manager','worker','viewer']::public.app_role[]);
  if not exists (select 1 from public.locations where id = p_location) then
    raise exception 'Неизвестная торговая точка';
  end if;
  update public.profiles set current_location_id = p_location where id = v.id;
end $$;

-- ---------- представления: дата смены, отменённые операции, минус-лист ----------
create or replace view public.v_history with (security_invoker = true) as
select m.id, m.created_at, o.id as operation_id, o.op_type, m.movement,
       m.location_id, l.code as location_code, l.name as location_name,
       m.user_id, pr.full_name as user_name, pr.login as user_login,
       m.product_id, p.name as product_name, c.name as category_name,
       m.qty, u.name as unit_name, p.unit_code,
       m.entered_qty, m.entered_unit, m.unit_price,
       o.reason, o.supplier, o.comment, o.transfer_id, o.inventory_id, o.sale_id, o.processing_id,
       o.business_date, o.reversal_of,
       exists (select 1 from public.operations r where r.reversal_of = o.id) as is_reversed
  from public.stock_movements m
  join public.operations o on o.id = m.operation_id
  join public.locations l on l.id = m.location_id
  join public.profiles pr on pr.id = m.user_id
  join public.products p on p.id = m.product_id
  join public.categories c on c.id = p.category_id
  join public.units u on u.code = p.unit_code;

create or replace view public.v_location_today with (security_invoker = true) as
select l.id as location_id, l.name,
  (select count(*) from public.stock_balances b where b.location_id = l.id and b.qty > 0) as products_in_stock,
  (select count(*) from public.operations o where o.location_id = l.id and o.op_type = 'receipt'
     and o.business_date = (now() at time zone 'Asia/Almaty')::date) as receipts_today,
  (select count(*) from public.operations o where o.location_id = l.id and o.op_type = 'expense'
     and o.business_date = (now() at time zone 'Asia/Almaty')::date) as expenses_today,
  (select count(*) from public.transfers t where t.from_location_id = l.id and t.status in ('sent','in_transit')) as outgoing_in_transit,
  (select count(*) from public.transfers t where t.to_location_id = l.id and t.status in ('sent','in_transit')) as incoming_waiting,
  (select count(*) from public.stock_shortages s where s.location_id = l.id and s.status = 'open') as open_shortages
from public.locations l;

create or replace view public.v_shortages with (security_invoker = true) as
select s.id, s.location_id, l.name as location_name, s.product_id, p.name as product_name, u.name as unit_name,
       s.qty_initial, s.qty_open, s.status, s.business_date, s.created_at
  from public.stock_shortages s
  join public.locations l on l.id = s.location_id
  join public.products p on p.id = s.product_id
  join public.units u on u.code = p.unit_code;

grant select on public.v_history, public.v_location_today, public.v_shortages to authenticated;

revoke execute on function public.op_reverse(uuid, uuid, text), public.trg_inventory_resolves_shortages()
  from public, anon, authenticated;
grant execute on function public.op_reverse(uuid, uuid, text) to authenticated;
