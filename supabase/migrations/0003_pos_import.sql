-- =====================================================================
-- Миграция 0003: загрузка продаж из отчёта кассы («Итоговый отчёт» → «Акт реализации»)
-- Вставлять в Supabase → SQL Editor → New query → Run (один раз)
-- =====================================================================

create extension if not exists btree_gist;

-- нормализация названий из кассы: регистр, «ё», лишние пробелы
create or replace function public.pos_norm(s text) returns text
language sql immutable as $$
  select regexp_replace(lower(replace(btrim(coalesce(s, '')), 'ё', 'е')), '\s+', ' ', 'g')
$$;

-- сопоставление «название в кассе» → «блюдо в меню сайта» (запоминается навсегда)
create table public.pos_aliases (
  pos_name_norm text primary key,
  pos_name      text not null,
  menu_item_id  uuid references public.menu_items (id),
  ignore        boolean not null default false,  -- не учитывать (например, если не нужно списывать)
  updated_by    uuid references public.profiles (id),
  updated_at    timestamptz not null default now(),
  check (ignore or menu_item_id is not null)
);

-- загруженные отчёты кассы (один отчёт = одна загрузка)
create table public.pos_imports (
  id            uuid primary key default gen_random_uuid(),
  location_id   smallint not null references public.locations (id),
  period_label  text not null,
  report_total  numeric(14, 2),
  lines_count   int not null,
  qty_total     numeric(14, 3),
  sale_id       uuid references public.sales (id),
  result        jsonb,
  created_by    uuid not null references public.profiles (id),
  created_at    timestamptz not null default now(),
  period        tstzrange not null,
  business_date date not null,
  unique (location_id, period_label),
  -- периоды отчётов одной точки не должны пересекаться (X- и Z-отчёт за одну смену)
  constraint pos_imports_no_overlap exclude using gist (location_id with =, period with &&)
);

-- «06.12.2026 11:01:42 - 07.12.2026 00:07:17» → интервал времени (Алматы)
create or replace function public.pos_period_range(p text) returns tstzrange
language plpgsql immutable as $$
declare m text[]; a text; b text;
begin
  m := regexp_match(coalesce(p, ''), '(\d{2}\.\d{2}\.\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?)\s*-\s*(\d{2}\.\d{2}\.\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?)');
  if m is null then raise exception 'Не удалось прочитать период отчёта: «%»', p; end if;
  a := regexp_replace(m[1], '\s+', ' '); b := regexp_replace(m[2], '\s+', ' ');
  if a !~ ':\d{2}:\d{2}$' then a := a || ':00'; end if;
  if b !~ ':\d{2}:\d{2}$' then b := b || ':00'; end if;
  return tstzrange(to_timestamp(a, 'DD.MM.YYYY HH24:MI:SS')::timestamp at time zone 'Asia/Almaty',
                   to_timestamp(b, 'DD.MM.YYYY HH24:MI:SS')::timestamp at time zone 'Asia/Almaty', '[]');
end $$;

alter table public.pos_aliases enable row level security;
alter table public.pos_imports enable row level security;
create policy read_active on public.pos_aliases for select to authenticated using (public.app_is_active());
create policy read_active on public.pos_imports for select to authenticated using (public.app_is_active());
revoke all on public.pos_aliases, public.pos_imports from anon, authenticated;
grant select on public.pos_aliases, public.pos_imports to authenticated;

create trigger audit_pos_aliases after insert or update or delete on public.pos_aliases
  for each row execute function public.trg_audit();

-- что спишется по набору позиций меню (раскрытие сетов, только подтверждённые рецептуры)
create or replace function public._sale_need(p_items jsonb)
returns table (product_id uuid, need numeric)
language sql stable security definer set search_path = public as $$
  with recursive tree as (
    select (e ->> 'menu_item_id')::uuid as menu_item_id, (e ->> 'qty')::numeric as qty, 1 as depth
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
    union all
    select c.component_id, (t.qty * c.qty)::numeric, t.depth + 1
      from tree t join public.menu_item_components c on c.set_id = t.menu_item_id
     where t.depth < 5
  )
  select rl.product_id, round(sum(t.qty * rl.qty), 3)
    from tree t
    join public.menu_items m on m.id = t.menu_item_id and m.recipe_confirmed
    join public.recipe_lines rl on rl.menu_item_id = m.id
   group by rl.product_id
$$;

create or replace function public._sale_unwritten(p_items jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  with recursive tree as (
    select (e ->> 'menu_item_id')::uuid as menu_item_id, 1 as depth
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
    union all
    select c.component_id, t.depth + 1
      from tree t join public.menu_item_components c on c.set_id = t.menu_item_id
     where t.depth < 5
  )
  select coalesce(jsonb_agg(distinct m.name), '[]'::jsonb)
    from tree t join public.menu_items m on m.id = t.menu_item_id
   where (not m.recipe_confirmed and exists (select 1 from public.recipe_lines rl where rl.menu_item_id = m.id))
      or (not exists (select 1 from public.menu_item_components c where c.set_id = m.id)
          and not exists (select 1 from public.recipe_lines rl where rl.menu_item_id = m.id))
$$;

-- сохранить сопоставления. p_items = [{"pos_name": "...", "menu_item_id": "..."} |
--   {"pos_name": "...", "ignore": true} | {"pos_name": "...", "create": true, "price": 950}]
create or replace function public.pos_aliases_save(p_items jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v public.profiles; it jsonb; v_mi uuid; v_name text; n int := 0;
begin
  v := public._require(array['owner','manager']::public.app_role[]);
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_name := btrim(it ->> 'pos_name');
    if coalesce(v_name, '') = '' then continue; end if;
    v_mi := nullif(it ->> 'menu_item_id', '')::uuid;
    if coalesce((it ->> 'create')::boolean, false) then
      select id into v_mi from public.menu_items where lower(btrim(name)) = lower(v_name);
      if v_mi is null then
        insert into public.menu_items (name, section, price, note)
        values (v_name, 'Из кассы', nullif(it ->> 'price', '')::numeric, 'Создано при загрузке отчёта кассы — добавьте рецептуру')
        returning id into v_mi;
      end if;
    end if;
    if not coalesce((it ->> 'ignore')::boolean, false) and v_mi is null then
      raise exception 'Для «%» выберите блюдо, «Создать новое» или «Не учитывать»', v_name;
    end if;
    insert into public.pos_aliases (pos_name_norm, pos_name, menu_item_id, ignore, updated_by, updated_at)
    values (public.pos_norm(v_name), v_name, case when coalesce((it ->> 'ignore')::boolean, false) then null else v_mi end,
            coalesce((it ->> 'ignore')::boolean, false), v.id, now())
    on conflict (pos_name_norm) do update
      set pos_name = excluded.pos_name, menu_item_id = excluded.menu_item_id, ignore = excluded.ignore,
          updated_by = excluded.updated_by, updated_at = now();
    n := n + 1;
  end loop;
  return n;
end $$;

-- строки отчёта → позиции меню (по сохранённым сопоставлениям)
create or replace function public._pos_items(p_lines jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('menu_item_id', s.menu_item_id, 'qty', s.q)), '[]'::jsonb)
    from (select a.menu_item_id, sum((l ->> 'qty')::numeric) as q
            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
            join public.pos_aliases a on a.pos_name_norm = public.pos_norm(l ->> 'pos_name')
           where not a.ignore and a.menu_item_id is not null
           group by a.menu_item_id
          having sum((l ->> 'qty')::numeric) > 0) s
$$;

-- предпросмотр: сколько чего спишется и хватит ли остатка
create or replace function public.pos_preview(p_location smallint, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_items jsonb; v_need jsonb; v_missing jsonb;
begin
  perform public._require(array['owner','manager','viewer']::public.app_role[]);
  select coalesce(jsonb_agg(x.n order by x.n), '[]'::jsonb) into v_missing
    from (select min(l ->> 'pos_name') as n
            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
            left join public.pos_aliases a on a.pos_name_norm = public.pos_norm(l ->> 'pos_name')
           where a.pos_name_norm is null
           group by public.pos_norm(l ->> 'pos_name')) x;
  v_items := public._pos_items(p_lines);
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', n.product_id, 'product_name', p.name, 'unit_name', u.name, 'need', n.need,
           'available', coalesce(b.qty, 0), 'short', greatest(n.need - coalesce(b.qty, 0), 0))
           order by (n.need > coalesce(b.qty, 0)) desc, p.name), '[]'::jsonb)
    into v_need
    from public._sale_need(v_items) n
    join public.products p on p.id = n.product_id
    join public.units u on u.code = p.unit_code
    left join public.stock_balances b on b.product_id = n.product_id and b.location_id = p_location;
  return jsonb_build_object('unmapped', v_missing, 'needs', v_need, 'not_written_off', public._sale_unwritten(v_items));
end $$;

-- провести отчёт кассы как продажу (один раз на точку и период)
create or replace function public.pos_import(
  p_location smallint, p_period text, p_report_total numeric, p_lines jsonb, p_report_location smallint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.profiles; v_imp uuid; v_items jsonb; v_missing text; v_res jsonb; v_prev public.pos_imports;
        v_range tstzrange; v_bdate date; v_sum numeric;
begin
  v := public._require(array['owner','manager','viewer']::public.app_role[]);
  if coalesce(btrim(p_period), '') = '' then raise exception 'В отчёте не найден период («На момент: … за …»)'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then raise exception 'В отчёте не найден «Акт реализации»'; end if;
  if p_report_location is not null and p_report_location <> p_location then
    raise exception 'Отчёт кассы относится к точке %, а выбрана %', 
      (select name from public.locations where id = p_report_location), (select name from public.locations where id = p_location);
  end if;
  select sum((l ->> 'sum')::numeric) into v_sum from jsonb_array_elements(p_lines) l;
  if p_report_total is not null and v_sum is not null and abs(v_sum - p_report_total) > 1 then
    raise exception 'Сумма строк отчёта (% ₸) не совпадает с «Итого» (% ₸). Отчёт прочитан не полностью — загрузите PDF заново.', v_sum, p_report_total;
  end if;
  v_range := public.pos_period_range(p_period);
  v_bdate := (lower(v_range) at time zone 'Asia/Almaty')::date;

  perform pg_advisory_xact_lock(hashtext('pos_import:' || p_location));
  select * into v_prev from public.pos_imports where location_id = p_location and period && v_range limit 1;
  if v_prev.id is not null then
    raise exception 'Отчёт за этот период уже загружен % (%, период %)', to_char(v_prev.created_at at time zone 'Asia/Almaty', 'DD.MM.YYYY HH24:MI'),
      (select full_name from public.profiles where id = v_prev.created_by), v_prev.period_label;
  end if;
  select string_agg(distinct l ->> 'pos_name', ', ') into v_missing
    from jsonb_array_elements(p_lines) l
    left join public.pos_aliases a on a.pos_name_norm = public.pos_norm(l ->> 'pos_name')
   where a.pos_name_norm is null;
  if v_missing is not null then raise exception 'Не сопоставлены позиции: %', v_missing; end if;

  v_items := public._pos_items(p_lines);
  insert into public.pos_imports (location_id, period_label, report_total, lines_count, qty_total, created_by, period, business_date)
  values (p_location, btrim(p_period), p_report_total, jsonb_array_length(p_lines),
          (select sum((l ->> 'qty')::numeric) from jsonb_array_elements(p_lines) l), v.id, v_range, v_bdate)
  returning id into v_imp;

  if jsonb_array_length(v_items) > 0 then
    perform set_config('app.business_date', v_bdate::text, true);
    perform set_config('app.via_pos', 'on', true);
    v_res := public.sale_register(md5('pos:' || p_location || ':' || btrim(p_period))::uuid, p_location, v_items,
                                  'Отчёт кассы за ' || btrim(p_period));
    perform set_config('app.via_pos', 'off', true);
    perform set_config('app.business_date', '', true);
    update public.pos_imports set sale_id = (v_res ->> 'sale_id')::uuid, result = v_res where id = v_imp;
  end if;
  return jsonb_build_object('import_id', v_imp, 'business_date', v_bdate) || coalesce(v_res, '{}'::jsonb);
end $$;

revoke execute on function public.pos_norm(text), public._sale_need(jsonb), public._sale_unwritten(jsonb),
  public._pos_items(jsonb), public.pos_aliases_save(jsonb), public.pos_preview(smallint, jsonb),
  public.pos_import(smallint, text, numeric, jsonb, smallint), public.pos_period_range(text) from public, anon, authenticated;
grant execute on function public.pos_aliases_save(jsonb), public.pos_preview(smallint, jsonb),
  public.pos_import(smallint, text, numeric, jsonb, smallint), public.pos_norm(text) to authenticated;
