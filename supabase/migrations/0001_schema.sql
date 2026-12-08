-- =====================================================================
-- QAZAQ BALYQ — складской учёт для двух точек (NAVOI, ESENJAN)
-- Миграция 0001: структура базы, функции операций, защита, RLS
-- Вставлять в Supabase → SQL Editor → New query → Run
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Перечисления
-- ---------------------------------------------------------------------
create type public.app_role as enum ('owner', 'manager', 'worker');

create type public.movement_type as enum (
  'initial',          -- начальный остаток
  'receipt',          -- приход
  'expense',          -- расход
  'transfer_out',     -- отправка перемещения
  'transfer_in',      -- приём перемещения
  'transfer_cancel',  -- возврат при отмене перемещения
  'inventory_adjust', -- корректировка по инвентаризации
  'sale',             -- списание по продаже (рецептура)
  'processing_out',   -- списание сырья при обработке
  'processing_in'     -- выход готового продукта после обработки
);

create type public.transfer_status as enum (
  'created', 'sent', 'in_transit', 'received', 'partial', 'discrepancy', 'cancelled'
);

create type public.expense_reason as enum ('cooking', 'spoilage', 'writeoff', 'other');

-- ---------------------------------------------------------------------
-- 2. Торговые точки — строго две
-- ---------------------------------------------------------------------
create table public.locations (
  id   smallint primary key,
  code text not null unique check (code in ('NAVOI', 'ESENJAN')),
  name text not null
);
insert into public.locations (id, code, name) values
  (1, 'NAVOI', 'Navoi'),
  (2, 'ESENJAN', 'Esenjan');

-- ---------------------------------------------------------------------
-- 3. Сотрудники (профиль к пользователю Supabase Auth)
-- ---------------------------------------------------------------------
create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  login               text not null unique check (login ~ '^[a-z0-9._-]{3,32}$'),
  full_name           text not null,
  role                public.app_role not null default 'worker',
  is_active           boolean not null default true,
  can_inventory       boolean not null default false,
  current_location_id smallint references public.locations (id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 4. Единицы измерения
-- ---------------------------------------------------------------------
create table public.units (
  code      text primary key,
  name      text not null,
  dimension text not null check (dimension in ('mass', 'volume', 'count', 'portion', 'pack')),
  factor    numeric(14, 6) not null check (factor > 0), -- множитель к базовой единице измерения
  is_base   boolean not null default false
);
insert into public.units (code, name, dimension, factor, is_base) values
  ('kg',      'кг',   'mass',    1,     true),
  ('g',       'г',    'mass',    0.001, false),
  ('l',       'л',    'volume',  1,     true),
  ('ml',      'мл',   'volume',  0.001, false),
  ('pcs',     'шт',   'count',   1,     true),
  ('portion', 'порц', 'portion', 1,     true),
  ('pack',    'уп',   'pack',    1,     true);

-- ---------------------------------------------------------------------
-- 5. Каталог: категории и продукты (один продукт на обе точки)
-- ---------------------------------------------------------------------
create table public.categories (
  id          serial primary key,
  name        text not null unique,
  sort_order  int not null default 100,
  is_archived boolean not null default false
);

create table public.products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  category_id int not null references public.categories (id),
  unit_code   text not null references public.units (code),
  kind        text not null default 'raw' check (kind in ('raw', 'processed', 'goods')),
  min_stock   numeric(14, 3) not null default 0 check (min_stock >= 0),
  note        text,
  is_archived boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index products_name_unique on public.products (lower(btrim(name)));

-- продукт хранится только в базовой единице (кг, л, шт, порц, уп)
create or replace function public.trg_products_base_unit() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from public.units u where u.code = new.unit_code and u.is_base) then
    raise exception 'Единица учёта продукта должна быть базовой: кг, л, шт, порц или уп';
  end if;
  if tg_op = 'UPDATE' and new.unit_code <> old.unit_code then
    if exists (select 1 from public.stock_movements m where m.product_id = new.id) then
      raise exception 'Нельзя сменить единицу измерения: по продукту уже есть операции. Создайте новый продукт, а старый отправьте в архив.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 6. Журнал операций и движений (единый учёт)
-- ---------------------------------------------------------------------
create table public.operations (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null unique,       -- защита от повторной отправки
  op_type           text not null check (op_type in
                     ('initial','receipt','expense','transfer_send','transfer_receive',
                      'transfer_cancel','inventory','sale','processing')),
  location_id       smallint not null references public.locations (id),
  user_id           uuid not null references public.profiles (id),
  reason            public.expense_reason,
  supplier          text,
  comment           text,
  transfer_id       uuid,
  inventory_id      uuid,
  sale_id           uuid,
  processing_id     uuid,
  created_at        timestamptz not null default now()
);
create index operations_created_idx on public.operations (created_at desc);
create index operations_user_idx on public.operations (user_id, created_at desc);

create table public.stock_movements (
  id           bigserial primary key,
  operation_id uuid not null references public.operations (id),
  location_id  smallint not null references public.locations (id),
  product_id   uuid not null references public.products (id),
  movement     public.movement_type not null,
  qty          numeric(14, 3) not null check (qty <> 0), -- со знаком, в базовой единице продукта
  entered_qty  numeric(14, 3),                           -- как ввёл сотрудник
  entered_unit text references public.units (code),
  unit_price   numeric(14, 2) check (unit_price is null or unit_price >= 0),
  user_id      uuid not null references public.profiles (id),
  created_at   timestamptz not null default now()
);
create index movements_product_idx on public.stock_movements (product_id, created_at desc);
create index movements_location_idx on public.stock_movements (location_id, created_at desc);
create index movements_operation_idx on public.stock_movements (operation_id);

-- Текущие остатки: меняются ТОЛЬКО функцией _apply_movement
create table public.stock_balances (
  location_id smallint not null references public.locations (id),
  product_id  uuid not null references public.products (id),
  qty         numeric(14, 3) not null default 0 check (qty >= 0),
  updated_at  timestamptz not null default now(),
  primary key (location_id, product_id)
);

-- ---------------------------------------------------------------------
-- 7. Перемещения
-- ---------------------------------------------------------------------
create table public.transfers (
  id               uuid primary key default gen_random_uuid(),
  number           bigserial unique,
  from_location_id smallint not null references public.locations (id),
  to_location_id   smallint not null references public.locations (id),
  status           public.transfer_status not null default 'in_transit',
  comment          text,
  created_by       uuid not null references public.profiles (id),
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  received_by      uuid references public.profiles (id),
  received_at      timestamptz,
  receive_comment  text,
  cancelled_by     uuid references public.profiles (id),
  cancelled_at     timestamptz,
  check (from_location_id <> to_location_id)
);
create index transfers_status_idx on public.transfers (status, created_at desc);

create table public.transfer_items (
  id           uuid primary key default gen_random_uuid(),
  transfer_id  uuid not null references public.transfers (id),
  product_id   uuid not null references public.products (id),
  qty_sent     numeric(14, 3) not null check (qty_sent > 0),
  qty_received numeric(14, 3) check (qty_received is null or qty_received >= 0),
  discrepancy  numeric(14, 3) generated always as
               (case when qty_received is null then null else qty_sent - qty_received end) stored,
  check (qty_received is null or qty_received <= qty_sent),
  unique (transfer_id, product_id)
);

-- ---------------------------------------------------------------------
-- 8. Инвентаризация
-- ---------------------------------------------------------------------
create table public.inventories (
  id           uuid primary key default gen_random_uuid(),
  location_id  smallint not null references public.locations (id),
  created_by   uuid not null references public.profiles (id),
  created_at   timestamptz not null default now(),
  comment      text
);

create table public.inventory_items (
  id           uuid primary key default gen_random_uuid(),
  inventory_id uuid not null references public.inventories (id),
  product_id   uuid not null references public.products (id),
  expected_qty numeric(14, 3) not null,
  actual_qty   numeric(14, 3) not null check (actual_qty >= 0),
  diff         numeric(14, 3) generated always as (actual_qty - expected_qty) stored,
  diff_pct     numeric(8, 2) generated always as
               (case when expected_qty = 0 then null
                     else round((actual_qty - expected_qty) / expected_qty * 100, 2) end) stored,
  unique (inventory_id, product_id)
);

-- ---------------------------------------------------------------------
-- 9. Меню, рецептуры, продажи
-- ---------------------------------------------------------------------
create table public.menu_items (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  section     text not null default 'Прочее',
  is_set      boolean not null default false,
  price       numeric(12, 2) check (price is null or price >= 0),
  -- рецептура подтверждена владельцем → только тогда продажи списывают продукты
  recipe_confirmed boolean not null default false,
  note        text,
  is_archived boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index menu_items_name_unique on public.menu_items (lower(btrim(name)));

-- ингредиенты блюда: сколько продукта (в базовой единице продукта) на 1 продажу
create table public.recipe_lines (
  id           uuid primary key default gen_random_uuid(),
  menu_item_id uuid not null references public.menu_items (id) on delete cascade,
  product_id   uuid not null references public.products (id),
  qty          numeric(14, 4) not null check (qty > 0),
  note         text,
  unique (menu_item_id, product_id)
);

-- состав сета: какие блюда и сколько входят в сет
create table public.menu_item_components (
  id           uuid primary key default gen_random_uuid(),
  set_id       uuid not null references public.menu_items (id) on delete cascade,
  component_id uuid not null references public.menu_items (id),
  qty          numeric(10, 3) not null check (qty > 0),
  check (set_id <> component_id),
  unique (set_id, component_id)
);

create table public.sales (
  id          uuid primary key default gen_random_uuid(),
  location_id smallint not null references public.locations (id),
  created_by  uuid not null references public.profiles (id),
  created_at  timestamptz not null default now(),
  comment     text
);

create table public.sale_items (
  id           uuid primary key default gen_random_uuid(),
  sale_id      uuid not null references public.sales (id),
  menu_item_id uuid not null references public.menu_items (id),
  qty          numeric(10, 3) not null check (qty > 0),
  price        numeric(12, 2)
);

-- ---------------------------------------------------------------------
-- 10. Обработка сырья (рыба и др.)
-- ---------------------------------------------------------------------
create table public.processings (
  id                uuid primary key default gen_random_uuid(),
  location_id       smallint not null references public.locations (id),
  source_product_id uuid not null references public.products (id),
  output_product_id uuid not null references public.products (id),
  source_qty        numeric(14, 3) not null check (source_qty > 0),
  cleaned_qty       numeric(14, 3) check (cleaned_qty is null or cleaned_qty >= 0),
  output_qty        numeric(14, 3) not null check (output_qty > 0),
  loss_qty          numeric(14, 3) generated always as (source_qty - output_qty) stored,
  yield_pct         numeric(6, 2) generated always as (round(output_qty / source_qty * 100, 2)) stored,
  created_by        uuid not null references public.profiles (id),
  created_at        timestamptz not null default now(),
  comment           text,
  check (source_product_id <> output_product_id),
  check (output_qty <= source_qty),
  check (cleaned_qty is null or (cleaned_qty <= source_qty and output_qty <= cleaned_qty))
);

-- ---------------------------------------------------------------------
-- 11. Журнал аудита
-- ---------------------------------------------------------------------
create table public.audit_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  user_id    uuid,
  table_name text not null,
  row_id     text,
  action     text not null,
  old_data   jsonb,
  new_data   jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);

-- =====================================================================
-- ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
-- =====================================================================

-- текущий профиль (только активный)
create or replace function public.app_me() returns public.profiles
language sql stable security definer set search_path = public as $$
  select p.* from public.profiles p where p.id = auth.uid() and p.is_active
$$;

create or replace function public.app_is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active)
$$;

create or replace function public.app_is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.is_active and p.role = 'owner')
$$;

create or replace function public.app_is_staff_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.is_active and p.role in ('owner', 'manager'))
$$;

-- проверка доступа: бросает ошибку, если нет прав
create or replace function public._require(p_roles public.app_role[]) returns public.profiles
language plpgsql stable security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if v.id is null then
    raise exception 'Нет доступа: войдите в систему' using errcode = '42501';
  end if;
  if not v.is_active then
    raise exception 'Аккаунт заблокирован. Обратитесь к владельцу.' using errcode = '42501';
  end if;
  if not (v.role = any (p_roles)) then
    raise exception 'Недостаточно прав для этой операции' using errcode = '42501';
  end if;
  return v;
end $$;

-- перевод количества в базовую единицу продукта
create or replace function public._to_base(p_product uuid, p_qty numeric, p_unit text)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare
  v_pu public.units; v_eu public.units;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Количество должно быть больше нуля';
  end if;
  select u.* into v_pu from public.products p join public.units u on u.code = p.unit_code
   where p.id = p_product;
  if v_pu.code is null then raise exception 'Продукт не найден'; end if;
  if p_unit is null or p_unit = v_pu.code then return round(p_qty, 3); end if;
  select * into v_eu from public.units where code = p_unit;
  if v_eu.code is null then raise exception 'Неизвестная единица измерения: %', p_unit; end if;
  if v_eu.dimension <> v_pu.dimension then
    raise exception 'Нельзя перевести «%» в «%»: единицы несовместимы', v_eu.name, v_pu.name;
  end if;
  return round(p_qty * v_eu.factor / v_pu.factor, 3);
end $$;

-- регистрация операции с защитой от повторов: возвращает id и признак «новая»
create or replace function public._begin_op(
  p_request_id uuid, p_type text, p_location smallint, p_user uuid,
  p_reason public.expense_reason default null, p_supplier text default null,
  p_comment text default null, out op_id uuid, out is_new boolean)
language plpgsql security definer set search_path = public as $$
begin
  if p_request_id is null then raise exception 'Не передан идентификатор запроса'; end if;
  if not exists (select 1 from public.locations where id = p_location) then
    raise exception 'Неизвестная торговая точка';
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

-- единственное место, где меняется остаток
create or replace function public._apply_movement(
  p_op uuid, p_location smallint, p_product uuid, p_delta numeric,
  p_type public.movement_type, p_user uuid,
  p_entered_qty numeric default null, p_entered_unit text default null,
  p_price numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_cur numeric; v_name text; v_unit text; v_loc text;
begin
  if p_delta = 0 then return; end if;
  perform set_config('app.balance_write', 'on', true);

  -- блокируем строку остатка, чтобы параллельные операции шли по очереди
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

  perform set_config('app.balance_write', 'off', true);
end $$;

create or replace function public._check_product_active(p_product uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.products where id = p_product) then
    raise exception 'Продукт не найден';
  end if;
  if exists (select 1 from public.products where id = p_product and is_archived) then
    raise exception 'Продукт в архиве — операции по нему запрещены';
  end if;
end $$;

-- =====================================================================
-- ЗАЩИТНЫЕ ТРИГГЕРЫ
-- =====================================================================

-- история неизменна: ни обновлять, ни удалять нельзя никому
create or replace function public.trg_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'Записи журнала нельзя изменять или удалять. Исправления — только корректирующей операцией.';
end $$;

-- operations: удалять нельзя; изменять можно только один раз — дописать ссылку на документ
create or replace function public.trg_operations_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Записи журнала нельзя удалять. Исправления — только корректирующей операцией.';
  end if;
  if (to_jsonb(new) - array['transfer_id','inventory_id','sale_id','processing_id'])
       <> (to_jsonb(old) - array['transfer_id','inventory_id','sale_id','processing_id'])
     or (old.transfer_id   is not null and new.transfer_id   is distinct from old.transfer_id)
     or (old.inventory_id  is not null and new.inventory_id  is distinct from old.inventory_id)
     or (old.sale_id       is not null and new.sale_id       is distinct from old.sale_id)
     or (old.processing_id is not null and new.processing_id is distinct from old.processing_id) then
    raise exception 'Записи журнала нельзя изменять. Исправления — только корректирующей операцией.';
  end if;
  return new;
end $$;
create trigger operations_immutable before update or delete on public.operations
  for each row execute function public.trg_operations_guard();
create trigger movements_immutable before update or delete on public.stock_movements
  for each row execute function public.trg_immutable();
create trigger inventory_items_immutable before update or delete on public.inventory_items
  for each row execute function public.trg_immutable();
create trigger inventories_immutable before update or delete on public.inventories
  for each row execute function public.trg_immutable();
create trigger sales_immutable before update or delete on public.sales
  for each row execute function public.trg_immutable();
create trigger sale_items_immutable before update or delete on public.sale_items
  for each row execute function public.trg_immutable();
create trigger processings_immutable before update or delete on public.processings
  for each row execute function public.trg_immutable();

-- остаток нельзя изменить «руками» — даже из панели Supabase
create or replace function public.trg_balance_guard() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('app.balance_write', true), 'off') <> 'on' then
    raise exception 'Остатки нельзя менять вручную. Используйте приход, расход, перемещение или инвентаризацию.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger balances_guard before insert or update or delete on public.stock_balances
  for each row execute function public.trg_balance_guard();

create trigger products_base_unit before insert or update on public.products
  for each row execute function public.trg_products_base_unit();

-- запрет третьей точки
create trigger locations_frozen before insert or update or delete on public.locations
  for each row execute function public.trg_immutable();

-- аудит изменений справочников и аккаунтов
create or replace function public.trg_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (user_id, table_name, row_id, action, old_data, new_data)
  values (auth.uid(), tg_table_name,
          coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id', ''),
          tg_op,
          case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create trigger audit_profiles after insert or update or delete on public.profiles
  for each row execute function public.trg_audit();
create trigger audit_products after insert or update or delete on public.products
  for each row execute function public.trg_audit();
create trigger audit_categories after insert or update or delete on public.categories
  for each row execute function public.trg_audit();
create trigger audit_menu_items after insert or update or delete on public.menu_items
  for each row execute function public.trg_audit();
create trigger audit_recipe_lines after insert or update or delete on public.recipe_lines
  for each row execute function public.trg_audit();
create trigger audit_components after insert or update or delete on public.menu_item_components
  for each row execute function public.trg_audit();
create trigger audit_transfers after insert or update on public.transfers
  for each row execute function public.trg_audit();

-- защита от смены роли/статуса в обход функций (только владелец через profile_update)
create or replace function public.trg_profiles_touch() returns trigger
language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.trg_profiles_touch();

-- =====================================================================
-- РАБОЧИЕ ФУНКЦИИ (вызываются с сайта)
-- =====================================================================

-- выбор точки после входа
create or replace function public.set_current_location(p_location smallint)
returns void language plpgsql security definer set search_path = public as $$
declare v public.profiles;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  if not exists (select 1 from public.locations where id = p_location) then
    raise exception 'Неизвестная торговая точка';
  end if;
  update public.profiles set current_location_id = p_location where id = v.id;
end $$;

-- ПРИХОД
create or replace function public.op_receipt(
  p_request_id uuid, p_location smallint, p_product uuid, p_qty numeric, p_unit text,
  p_price numeric default null, p_supplier text default null, p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.profiles; o record; v_base numeric;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  perform public._check_product_active(p_product);
  v_base := public._to_base(p_product, p_qty, p_unit);
  select * into o from public._begin_op(p_request_id, 'receipt', p_location, v.id, null, p_supplier, p_comment);
  if not o.is_new then return o.op_id; end if;
  perform public._apply_movement(o.op_id, p_location, p_product, v_base, 'receipt', v.id, p_qty, p_unit, p_price);
  return o.op_id;
end $$;

-- НАЧАЛЬНЫЙ ОСТАТОК (только владелец/менеджер, один раз на продукт и точку)
create or replace function public.op_initial(
  p_request_id uuid, p_location smallint, p_product uuid, p_qty numeric, p_unit text,
  p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.profiles; o record; v_base numeric;
begin
  v := public._require(array['owner','manager']::public.app_role[]);
  perform public._check_product_active(p_product);
  if exists (select 1 from public.stock_movements
             where product_id = p_product and location_id = p_location) then
    raise exception 'По этому продукту на этой точке уже есть операции. Используйте инвентаризацию.';
  end if;
  v_base := public._to_base(p_product, p_qty, p_unit);
  select * into o from public._begin_op(p_request_id, 'initial', p_location, v.id, null, null, p_comment);
  if not o.is_new then return o.op_id; end if;
  perform public._apply_movement(o.op_id, p_location, p_product, v_base, 'initial', v.id, p_qty, p_unit);
  return o.op_id;
end $$;

-- РАСХОД
create or replace function public.op_expense(
  p_request_id uuid, p_location smallint, p_product uuid, p_qty numeric, p_unit text,
  p_reason public.expense_reason, p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.profiles; o record; v_base numeric;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  perform public._check_product_active(p_product);
  if p_reason is null then raise exception 'Укажите причину расхода'; end if;
  if p_reason = 'other' and coalesce(btrim(p_comment), '') = '' then
    raise exception 'Для причины «Другое» обязателен комментарий';
  end if;
  -- защита от двойного списания: продукт уже списывается автоматически по продажам
  if p_reason = 'cooking' and exists (
      select 1 from public.recipe_lines r join public.menu_items m on m.id = r.menu_item_id
       where r.product_id = p_product and m.recipe_confirmed and not m.is_archived) then
    raise exception 'Этот продукт списывается автоматически по продажам (рецептура подтверждена). Ручной расход «Приготовление» привёл бы к двойному списанию. Выберите «Порча», «Списание» или «Другое».';
  end if;
  v_base := public._to_base(p_product, p_qty, p_unit);
  select * into o from public._begin_op(p_request_id, 'expense', p_location, v.id, p_reason, null, p_comment);
  if not o.is_new then return o.op_id; end if;
  perform public._apply_movement(o.op_id, p_location, p_product, -v_base, 'expense', v.id, p_qty, p_unit);
  return o.op_id;
end $$;

-- ПЕРЕМЕЩЕНИЕ: отправка. p_items = [{"product_id": "...", "qty": 10, "unit": "kg"}]
create or replace function public.transfer_send(
  p_request_id uuid, p_from smallint, p_to smallint, p_items jsonb, p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v public.profiles; o record; v_tr uuid; it jsonb; v_base numeric; v_product uuid;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  if p_from = p_to then raise exception 'Точка отправления и получения должны отличаться'; end if;
  if not exists (select 1 from public.locations where id = p_to) then
    raise exception 'Неизвестная точка получения';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Добавьте хотя бы один продукт';
  end if;

  select * into o from public._begin_op(p_request_id, 'transfer_send', p_from, v.id, null, null, p_comment);
  if not o.is_new then
    select transfer_id into v_tr from public.operations where id = o.op_id;
    return v_tr;
  end if;

  insert into public.transfers (from_location_id, to_location_id, status, comment, created_by, sent_at)
  values (p_from, p_to, 'in_transit', nullif(btrim(p_comment), ''), v.id, now())
  returning id into v_tr;

  -- в operations разрешено один раз дописать ссылку на документ (см. trg_operations_guard)
  update public.operations set transfer_id = v_tr where id = o.op_id;

  for it in select * from jsonb_array_elements(p_items) loop
    v_product := (it ->> 'product_id')::uuid;
    perform public._check_product_active(v_product);
    v_base := public._to_base(v_product, (it ->> 'qty')::numeric, it ->> 'unit');
    insert into public.transfer_items (transfer_id, product_id, qty_sent)
    values (v_tr, v_product, v_base);
    perform public._apply_movement(o.op_id, p_from, v_product, -v_base, 'transfer_out', v.id,
                                   (it ->> 'qty')::numeric, it ->> 'unit');
  end loop;
  return v_tr;
end $$;

-- ПЕРЕМЕЩЕНИЕ: приём. p_items = [{"item_id": "...", "qty_received": 9.5}]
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

-- ПЕРЕМЕЩЕНИЕ: отмена (товар возвращается на точку отправления)
create or replace function public.transfer_cancel(p_request_id uuid, p_transfer uuid, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
declare v public.profiles; o record; t public.transfers; ti public.transfer_items;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  select * into t from public.transfers where id = p_transfer for update;
  if t.id is null then raise exception 'Перемещение не найдено'; end if;
  if v.role = 'worker' and t.created_by <> v.id then
    raise exception 'Отменить перемещение может только отправитель, менеджер или владелец';
  end if;
  if coalesce(btrim(p_comment), '') = '' then raise exception 'Укажите причину отмены'; end if;

  select * into o from public._begin_op(p_request_id, 'transfer_cancel', t.from_location_id, v.id, null, null, p_comment);
  if not o.is_new then return; end if;
  if t.status not in ('sent', 'in_transit') then
    raise exception 'Отменить можно только перемещение «В пути» (сейчас: %)', t.status;
  end if;

  update public.operations set transfer_id = t.id where id = o.op_id;

  for ti in select * from public.transfer_items where transfer_id = t.id loop
    perform public._apply_movement(o.op_id, t.from_location_id, ti.product_id, ti.qty_sent, 'transfer_cancel', v.id, ti.qty_sent, null);
  end loop;
  update public.transfers set status = 'cancelled', cancelled_by = v.id, cancelled_at = now() where id = t.id;
end $$;

-- ИНВЕНТАРИЗАЦИЯ. p_items = [{"product_id": "...", "actual_qty": 25}]
create or replace function public.inventory_confirm(
  p_request_id uuid, p_location smallint, p_items jsonb, p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v public.profiles; o record; v_inv uuid; it jsonb; v_product uuid; v_actual numeric; v_expected numeric;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  if v.role = 'worker' and not v.can_inventory then
    raise exception 'Инвентаризация вам не разрешена. Обратитесь к владельцу.' using errcode = '42501';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Нет ни одной позиции для инвентаризации';
  end if;

  select * into o from public._begin_op(p_request_id, 'inventory', p_location, v.id, null, null, p_comment);
  if not o.is_new then
    select inventory_id into v_inv from public.operations where id = o.op_id;
    return v_inv;
  end if;

  insert into public.inventories (location_id, created_by, comment)
  values (p_location, v.id, nullif(btrim(p_comment), '')) returning id into v_inv;

  update public.operations set inventory_id = v_inv where id = o.op_id;

  for it in select * from jsonb_array_elements(p_items) loop
    v_product := (it ->> 'product_id')::uuid;
    v_actual := round((it ->> 'actual_qty')::numeric, 3);
    if v_actual is null or v_actual < 0 then
      raise exception 'Фактический остаток должен быть 0 или больше';
    end if;
    perform set_config('app.balance_write', 'on', true);
    insert into public.stock_balances (location_id, product_id, qty) values (p_location, v_product, 0)
      on conflict do nothing;
    perform set_config('app.balance_write', 'off', true);
    -- расчётный остаток берём под блокировкой в момент подтверждения
    select qty into v_expected from public.stock_balances
     where location_id = p_location and product_id = v_product for update;
    insert into public.inventory_items (inventory_id, product_id, expected_qty, actual_qty)
    values (v_inv, v_product, v_expected, v_actual);
    perform public._apply_movement(o.op_id, p_location, v_product, v_actual - v_expected, 'inventory_adjust', v.id, v_actual, null);
  end loop;
  return v_inv;
end $$;

-- ПРОДАЖА (ручной ввод). p_items = [{"menu_item_id": "...", "qty": 2}]
-- Сеты раскрываются в блюда, блюда — в продукты по ПОДТВЕРЖДЁННЫМ рецептурам.
create or replace function public.sale_register(
  p_request_id uuid, p_location smallint, p_items jsonb, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.profiles; o record; v_sale uuid; r record; v_skipped jsonb;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Добавьте хотя бы одну позицию меню';
  end if;

  select * into o from public._begin_op(p_request_id, 'sale', p_location, v.id, null, null, p_comment);
  if not o.is_new then
    select sale_id into v_sale from public.operations where id = o.op_id;
    return jsonb_build_object('sale_id', v_sale, 'repeated', true);
  end if;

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

  create temp table if not exists _sale_tree (menu_item_id uuid, qty numeric, depth int) on commit drop;
  truncate _sale_tree;
  insert into _sale_tree
  with recursive tree as (
    select si.menu_item_id, si.qty::numeric, 1 as depth from public.sale_items si where si.sale_id = v_sale
    union all
    select c.component_id, (t.qty * c.qty)::numeric, t.depth + 1
      from tree t join public.menu_item_components c on c.set_id = t.menu_item_id
     where t.depth < 5
  ) select * from tree;

  -- блюда без подтверждённой рецептуры (и без состава) — не списываются, сообщаем
  select coalesce(jsonb_agg(distinct m.name), '[]'::jsonb) into v_skipped
    from _sale_tree t join public.menu_items m on m.id = t.menu_item_id
   where not exists (select 1 from public.menu_item_components c where c.set_id = m.id)
     and (not m.recipe_confirmed or not exists (select 1 from public.recipe_lines rl where rl.menu_item_id = m.id));

  for r in
    select rl.product_id, round(sum(t.qty * rl.qty), 3) as need
      from _sale_tree t
      join public.menu_items m on m.id = t.menu_item_id and m.recipe_confirmed
      join public.recipe_lines rl on rl.menu_item_id = m.id
     group by rl.product_id
     order by rl.product_id   -- единый порядок блокировок против взаимоблокировок
  loop
    if r.need > 0 then
      perform public._apply_movement(o.op_id, p_location, r.product_id, -r.need, 'sale', v.id, r.need, null);
    end if;
  end loop;

  return jsonb_build_object('sale_id', v_sale, 'not_written_off', v_skipped);
end $$;

-- ОБРАБОТКА СЫРЬЯ (например, очистка рыбы)
create or replace function public.processing_register(
  p_request_id uuid, p_location smallint, p_source uuid, p_source_qty numeric,
  p_cleaned_qty numeric, p_output uuid, p_output_qty numeric, p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.profiles; o record; v_id uuid; d1 text; d2 text;
begin
  v := public._require(array['owner','manager','worker']::public.app_role[]);
  perform public._check_product_active(p_source);
  perform public._check_product_active(p_output);
  select u.dimension into d1 from public.products p join public.units u on u.code = p.unit_code where p.id = p_source;
  select u.dimension into d2 from public.products p join public.units u on u.code = p.unit_code where p.id = p_output;
  if d1 <> d2 then raise exception 'Сырьё и готовый продукт должны учитываться в одной единице (например, оба в кг)'; end if;
  if p_source_qty is null or p_source_qty <= 0 or p_output_qty is null or p_output_qty <= 0 then
    raise exception 'Вес должен быть больше нуля';
  end if;
  if p_output_qty > p_source_qty then raise exception 'Вес после обработки не может быть больше исходного'; end if;
  if p_cleaned_qty is not null and (p_cleaned_qty > p_source_qty or p_output_qty > p_cleaned_qty) then
    raise exception 'Проверьте веса: исходный ≥ после очистки ≥ после обработки';
  end if;

  select * into o from public._begin_op(p_request_id, 'processing', p_location, v.id, null, null, p_comment);
  if not o.is_new then
    select processing_id into v_id from public.operations where id = o.op_id;
    return v_id;
  end if;

  insert into public.processings (location_id, source_product_id, output_product_id, source_qty, cleaned_qty, output_qty, created_by, comment)
  values (p_location, p_source, p_output, round(p_source_qty, 3), round(p_cleaned_qty, 3), round(p_output_qty, 3), v.id, nullif(btrim(p_comment), ''))
  returning id into v_id;

  update public.operations set processing_id = v_id where id = o.op_id;

  perform public._apply_movement(o.op_id, p_location, p_source, -round(p_source_qty, 3), 'processing_out', v.id, p_source_qty, null);
  perform public._apply_movement(o.op_id, p_location, p_output, round(p_output_qty, 3), 'processing_in', v.id, p_output_qty, null);
  return v_id;
end $$;

-- =====================================================================
-- ФУНКЦИИ ВЛАДЕЛЬЦА: справочники, рецептуры, сотрудники
-- =====================================================================

create or replace function public.category_save(p_id int, p_name text, p_sort int default 100, p_archived boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare v_id int;
begin
  perform public._require(array['owner']::public.app_role[]);
  if coalesce(btrim(p_name), '') = '' then raise exception 'Введите название категории'; end if;
  if p_id is null then
    insert into public.categories (name, sort_order) values (btrim(p_name), coalesce(p_sort, 100)) returning id into v_id;
  else
    update public.categories set name = btrim(p_name), sort_order = coalesce(p_sort, 100), is_archived = coalesce(p_archived, false)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.product_save(
  p_id uuid, p_name text, p_category int, p_unit text, p_kind text default 'raw',
  p_min_stock numeric default 0, p_note text default null, p_archived boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._require(array['owner']::public.app_role[]);
  if coalesce(btrim(p_name), '') = '' then raise exception 'Введите название продукта'; end if;
  if exists (select 1 from public.products where lower(btrim(name)) = lower(btrim(p_name)) and id is distinct from p_id) then
    raise exception 'Продукт «%» уже есть в каталоге. Дубликаты не допускаются.', btrim(p_name);
  end if;
  if p_id is null then
    insert into public.products (name, category_id, unit_code, kind, min_stock, note)
    values (btrim(p_name), p_category, p_unit, coalesce(p_kind, 'raw'), coalesce(p_min_stock, 0), p_note)
    returning id into v_id;
  else
    update public.products set name = btrim(p_name), category_id = p_category, unit_code = p_unit,
           kind = coalesce(p_kind, 'raw'), min_stock = coalesce(p_min_stock, 0), note = p_note,
           is_archived = coalesce(p_archived, false)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Продукт не найден'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.menu_item_save(
  p_id uuid, p_name text, p_section text, p_is_set boolean, p_price numeric,
  p_note text default null, p_archived boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._require(array['owner']::public.app_role[]);
  if coalesce(btrim(p_name), '') = '' then raise exception 'Введите название блюда'; end if;
  if p_id is null then
    insert into public.menu_items (name, section, is_set, price, note)
    values (btrim(p_name), coalesce(nullif(btrim(p_section), ''), 'Прочее'), coalesce(p_is_set, false), p_price, p_note)
    returning id into v_id;
  else
    update public.menu_items set name = btrim(p_name), section = coalesce(nullif(btrim(p_section), ''), 'Прочее'),
           is_set = coalesce(p_is_set, false), price = p_price, note = p_note,
           is_archived = coalesce(p_archived, false), updated_at = now()
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- задать рецептуру блюда целиком. p_lines = [{"product_id": "...", "qty": 0.5, "unit": "kg"}]
create or replace function public.recipe_save(p_menu_item uuid, p_lines jsonb, p_confirmed boolean)
returns void language plpgsql security definer set search_path = public as $$
declare it jsonb; v_pid uuid;
begin
  perform public._require(array['owner']::public.app_role[]);
  if not exists (select 1 from public.menu_items where id = p_menu_item) then raise exception 'Блюдо не найдено'; end if;
  delete from public.recipe_lines where menu_item_id = p_menu_item;
  for it in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_pid := (it ->> 'product_id')::uuid;
    perform public._check_product_active(v_pid);
    insert into public.recipe_lines (menu_item_id, product_id, qty, note)
    values (p_menu_item, v_pid, public._to_base(v_pid, (it ->> 'qty')::numeric, it ->> 'unit'), it ->> 'note');
  end loop;
  if coalesce(p_confirmed, false) and not exists (select 1 from public.recipe_lines where menu_item_id = p_menu_item) then
    raise exception 'Нельзя подтвердить пустую рецептуру';
  end if;
  update public.menu_items set recipe_confirmed = coalesce(p_confirmed, false), updated_at = now() where id = p_menu_item;
end $$;

-- задать состав сета. p_lines = [{"component_id": "...", "qty": 2}]
create or replace function public.set_components_save(p_set uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._require(array['owner']::public.app_role[]);
  delete from public.menu_item_components where set_id = p_set;
  insert into public.menu_item_components (set_id, component_id, qty)
  select p_set, (e ->> 'component_id')::uuid, (e ->> 'qty')::numeric
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e;
  update public.menu_items set is_set = true, updated_at = now() where id = p_set;
end $$;

-- изменение сотрудника (роль, блокировка, разрешение инвентаризации)
create or replace function public.profile_update(
  p_id uuid, p_full_name text, p_role public.app_role, p_is_active boolean, p_can_inventory boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v public.profiles;
begin
  v := public._require(array['owner']::public.app_role[]);
  if p_id = v.id and (p_role <> 'owner' or not p_is_active) then
    raise exception 'Нельзя снять с себя роль владельца или заблокировать себя';
  end if;
  update public.profiles set full_name = coalesce(nullif(btrim(p_full_name), ''), full_name),
         role = p_role, is_active = p_is_active, can_inventory = p_can_inventory
   where id = p_id;
  if not found then raise exception 'Сотрудник не найден'; end if;
end $$;

-- первый владелец (работает, только пока владельца нет). Вызывать в SQL Editor.
create or replace function public.bootstrap_owner(p_email text, p_login text, p_full_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid;
begin
  if exists (select 1 from public.profiles where role = 'owner') then
    raise exception 'Владелец уже создан. Новых сотрудников добавляйте через сайт.';
  end if;
  select id into v_uid from auth.users where lower(email) = lower(p_email);
  if v_uid is null then raise exception 'Пользователь % не найден в Authentication → Users', p_email; end if;
  insert into public.profiles (id, login, full_name, role, is_active, can_inventory)
  values (v_uid, lower(p_login), p_full_name, 'owner', true, true);
  return v_uid;
end $$;

-- =====================================================================
-- ПРЕДСТАВЛЕНИЯ ДЛЯ СТРАНИЦ (security_invoker → работает RLS)
-- =====================================================================

create or replace view public.v_in_transit with (security_invoker = true) as
select ti.product_id, t.from_location_id, t.to_location_id, sum(ti.qty_sent) as qty
  from public.transfer_items ti join public.transfers t on t.id = ti.transfer_id
 where t.status in ('sent', 'in_transit')
 group by ti.product_id, t.from_location_id, t.to_location_id;

create or replace view public.v_stock with (security_invoker = true) as
select p.id as product_id, p.name as product_name, p.kind, p.min_stock, p.is_archived,
       c.id as category_id, c.name as category_name, c.sort_order,
       u.code as unit_code, u.name as unit_name,
       coalesce(sum(b.qty) filter (where b.location_id = 1), 0) as navoi_qty,
       coalesce(sum(b.qty) filter (where b.location_id = 2), 0) as esenjan_qty,
       coalesce(sum(b.qty), 0) as on_hand_qty,
       coalesce((select sum(it.qty) from public.v_in_transit it where it.product_id = p.id), 0) as in_transit_qty,
       coalesce(sum(b.qty), 0) +
       coalesce((select sum(it.qty) from public.v_in_transit it where it.product_id = p.id), 0) as network_qty
  from public.products p
  join public.categories c on c.id = p.category_id
  join public.units u on u.code = p.unit_code
  left join public.stock_balances b on b.product_id = p.id
 group by p.id, c.id, u.code;

create or replace view public.v_history with (security_invoker = true) as
select m.id, m.created_at, o.id as operation_id, o.op_type, m.movement,
       m.location_id, l.code as location_code, l.name as location_name,
       m.user_id, pr.full_name as user_name, pr.login as user_login,
       m.product_id, p.name as product_name, c.name as category_name,
       m.qty, u.name as unit_name, p.unit_code,
       m.entered_qty, m.entered_unit, m.unit_price,
       o.reason, o.supplier, o.comment, o.transfer_id, o.inventory_id, o.sale_id, o.processing_id
  from public.stock_movements m
  join public.operations o on o.id = m.operation_id
  join public.locations l on l.id = m.location_id
  join public.profiles pr on pr.id = m.user_id
  join public.products p on p.id = m.product_id
  join public.categories c on c.id = p.category_id
  join public.units u on u.code = p.unit_code;

create or replace view public.v_transfers with (security_invoker = true) as
select t.*, lf.name as from_name, lt.name as to_name,
       cb.full_name as created_by_name, rb.full_name as received_by_name,
       (select jsonb_agg(jsonb_build_object(
          'id', ti.id, 'product_id', ti.product_id, 'product_name', p.name, 'unit_name', u.name,
          'qty_sent', ti.qty_sent, 'qty_received', ti.qty_received, 'discrepancy', ti.discrepancy)
          order by p.name)
          from public.transfer_items ti join public.products p on p.id = ti.product_id
          join public.units u on u.code = p.unit_code where ti.transfer_id = t.id) as items
  from public.transfers t
  join public.locations lf on lf.id = t.from_location_id
  join public.locations lt on lt.id = t.to_location_id
  join public.profiles cb on cb.id = t.created_by
  left join public.profiles rb on rb.id = t.received_by;

-- показатели точек за сегодня (время Алматы)
create or replace view public.v_location_today with (security_invoker = true) as
select l.id as location_id, l.name,
  (select count(*) from public.stock_balances b where b.location_id = l.id and b.qty > 0) as products_in_stock,
  (select count(*) from public.operations o where o.location_id = l.id and o.op_type = 'receipt'
     and (o.created_at at time zone 'Asia/Almaty')::date = (now() at time zone 'Asia/Almaty')::date) as receipts_today,
  (select count(*) from public.operations o where o.location_id = l.id and o.op_type in ('expense', 'sale')
     and (o.created_at at time zone 'Asia/Almaty')::date = (now() at time zone 'Asia/Almaty')::date) as expenses_today,
  (select count(*) from public.transfers t where t.from_location_id = l.id and t.status in ('sent','in_transit')) as outgoing_in_transit,
  (select count(*) from public.transfers t where t.to_location_id = l.id and t.status in ('sent','in_transit')) as incoming_waiting
from public.locations l;

-- =====================================================================
-- ROW LEVEL SECURITY: читать могут только активные сотрудники,
-- писать напрямую не может никто — только через функции выше
-- =====================================================================
alter table public.locations            enable row level security;
alter table public.profiles             enable row level security;
alter table public.units                enable row level security;
alter table public.categories           enable row level security;
alter table public.products             enable row level security;
alter table public.operations           enable row level security;
alter table public.stock_movements      enable row level security;
alter table public.stock_balances       enable row level security;
alter table public.transfers            enable row level security;
alter table public.transfer_items       enable row level security;
alter table public.inventories          enable row level security;
alter table public.inventory_items      enable row level security;
alter table public.menu_items           enable row level security;
alter table public.recipe_lines         enable row level security;
alter table public.menu_item_components enable row level security;
alter table public.sales                enable row level security;
alter table public.sale_items           enable row level security;
alter table public.processings          enable row level security;
alter table public.audit_log            enable row level security;

create policy read_active on public.locations            for select to authenticated using (public.app_is_active());
create policy read_active on public.profiles             for select to authenticated using (public.app_is_active());
create policy read_active on public.units                for select to authenticated using (public.app_is_active());
create policy read_active on public.categories           for select to authenticated using (public.app_is_active());
create policy read_active on public.products             for select to authenticated using (public.app_is_active());
create policy read_active on public.operations           for select to authenticated using (public.app_is_active());
create policy read_active on public.stock_movements      for select to authenticated using (public.app_is_active());
create policy read_active on public.stock_balances       for select to authenticated using (public.app_is_active());
create policy read_active on public.transfers            for select to authenticated using (public.app_is_active());
create policy read_active on public.transfer_items       for select to authenticated using (public.app_is_active());
create policy read_active on public.inventories          for select to authenticated using (public.app_is_active());
create policy read_active on public.inventory_items      for select to authenticated using (public.app_is_active());
create policy read_active on public.menu_items           for select to authenticated using (public.app_is_active());
create policy read_active on public.recipe_lines         for select to authenticated using (public.app_is_active());
create policy read_active on public.menu_item_components for select to authenticated using (public.app_is_active());
create policy read_active on public.sales                for select to authenticated using (public.app_is_active());
create policy read_active on public.sale_items           for select to authenticated using (public.app_is_active());
create policy read_active on public.processings          for select to authenticated using (public.app_is_active());
-- аудит видит только владелец
create policy read_owner  on public.audit_log            for select to authenticated using (public.app_is_owner());
-- свой профиль виден даже заблокированному (чтобы показать сообщение о блокировке)
create policy read_self   on public.profiles             for select to authenticated using (id = auth.uid());

-- права на уровне таблиц: только чтение
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;

-- функции: внутренние закрыты, рабочие — только для вошедших
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.app_me(), public.app_is_active(), public.app_is_owner(), public.app_is_staff_manager(),
  public.set_current_location(smallint),
  public.op_receipt(uuid, smallint, uuid, numeric, text, numeric, text, text),
  public.op_initial(uuid, smallint, uuid, numeric, text, text),
  public.op_expense(uuid, smallint, uuid, numeric, text, public.expense_reason, text),
  public.transfer_send(uuid, smallint, smallint, jsonb, text),
  public.transfer_receive(uuid, uuid, jsonb, text),
  public.transfer_cancel(uuid, uuid, text),
  public.inventory_confirm(uuid, smallint, jsonb, text),
  public.sale_register(uuid, smallint, jsonb, text),
  public.processing_register(uuid, smallint, uuid, numeric, numeric, uuid, numeric, text),
  public.category_save(int, text, int, boolean),
  public.product_save(uuid, text, int, text, text, numeric, text, boolean),
  public.menu_item_save(uuid, text, text, boolean, numeric, text, boolean),
  public.recipe_save(uuid, jsonb, boolean),
  public.set_components_save(uuid, jsonb),
  public.profile_update(uuid, text, public.app_role, boolean, boolean)
to authenticated;
-- bootstrap_owner доступен только из SQL Editor (роль postgres)

-- =====================================================================
-- REALTIME: обновление остатков и перемещений без перезагрузки
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.stock_balances, public.transfers, public.operations;
  end if;
end $$;
