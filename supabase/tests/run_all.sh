#!/bin/bash
# Для разработчика: прогон всех тестов базы на локальном PostgreSQL 15+.
# Использование: PGHOST=localhost PGPORT=5432 PGUSER=postgres bash supabase/tests/run_all.sh
set -e
cd "$(dirname "$0")/.."
export PGHOST=${PGHOST:-localhost} PGPORT=${PGPORT:-5432} PGUSER=${PGUSER:-postgres}
base() {
  psql -q -c "drop database if exists qb" -c "create database qb"
  psql -d qb -q -v ON_ERROR_STOP=1 -f tests/00_supabase_shim.sql -f migrations/0001_schema.sql -f migrations/0002_seed_menu.sql >/dev/null 2>&1
  cat migrations/0003_pos_import.sql migrations/0005_stage2.sql | psql -d qb -1 -q -v ON_ERROR_STOP=1 >/dev/null 2>&1
}
base
psql -d qb -q -v ON_ERROR_STOP=1 -f tests/01_scenarios.sql -f tests/03_pos_import.sql 2>&1 | grep -E "OK:|ERROR|НЕ ПРОЙДЕН" | sed 's/.*NOTICE:  //'
psql -d qb -q -v ON_ERROR_STOP=1 -f migrations/0004_confirm_recipes.sql | grep -E "^ +[0-9]" | sed 's/^/Рецептуры (подтверждено | черновики): /'
base
bash tests/02_concurrency.sh
