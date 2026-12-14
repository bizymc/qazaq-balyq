-- =====================================================================
-- Миграция 0004: подтвердить все рецептуры, у которых норма известна из меню
-- (рыба по весу: «Сазан 0,5 кг» → списывает 0,5 кг продукта «Сазан»,
--  картофель, креветки, напитки, кымыз/шубат, рыбная часть сетов).
-- Блюда без нормы (шашлык, салаты, плов…) остаются черновиками.
-- Вставлять в Supabase → SQL Editor → New query → Run
-- =====================================================================
update public.menu_items m
   set recipe_confirmed = true, updated_at = now()
 where not m.recipe_confirmed
   and exists (select 1 from public.recipe_lines r where r.menu_item_id = m.id);

-- проверка: сколько подтверждено и что осталось черновиком
select count(*) filter (where recipe_confirmed) as подтверждено,
       count(*) filter (where not recipe_confirmed) as черновики
  from public.menu_items where not is_archived;
