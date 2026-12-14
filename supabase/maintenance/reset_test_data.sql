-- =====================================================================
-- СБРОС ТЕСТОВЫХ ОПЕРАЦИЙ. Только до начала реальной работы!
-- Удаляет: все приходы, расходы, перемещения, инвентаризации, продажи,
-- обработки, загруженные отчёты кассы, минус-лист и обнуляет остатки.
-- Запускать ПОСЛЕ файла обновления (ШАГ_1_обновление_базы.sql).
-- Сохраняет: сотрудников, продукты, категории, меню, рецептуры,
-- сопоставления названий кассы, журнал аудита.
-- Supabase → SQL Editor → New query → вставить → Run.
-- =====================================================================
truncate table
  public.stock_shortages,
  public.pos_imports,
  public.sale_items, public.sales,
  public.processings,
  public.inventory_items, public.inventories,
  public.transfer_items, public.transfers,
  public.stock_movements, public.operations,
  public.stock_balances
restart identity;

insert into public.audit_log (table_name, action, new_data)
values ('reset', 'RESET', jsonb_build_object('note', 'Сброс тестовых операций перед запуском'));

-- проверка: всё должно быть 0
select (select count(*) from public.operations) as операций,
       (select count(*) from public.transfers)  as перемещений,
       (select count(*) from public.stock_balances) as остатков;
