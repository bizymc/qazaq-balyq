#!/bin/bash
# Для разработчика: прогон всех тестов базы на локальном PostgreSQL 15+.
# Использование: PGHOST=localhost PGPORT=5432 PGUSER=postgres bash supabase/tests/run_all.sh
set -e
cd "$(dirname "$0")/.."
export PGHOST=${PGHOST:-localhost} PGPORT=${PGPORT:-5432} PGUSER=${PGUSER:-postgres}
psql -q -c "drop database if exists qb" -c "create database qb"
psql -d qb -q -v ON_ERROR_STOP=1 -f tests/00_supabase_shim.sql -f migrations/0001_schema.sql -f migrations/0002_seed_menu.sql -f tests/01_scenarios.sql 2>&1 | grep -E "OK:|ERROR|НЕ ПРОЙДЕН" | sed 's/.*NOTICE:  //'
psql -q -c "drop database if exists qb" -c "create database qb"
psql -d qb -q -v ON_ERROR_STOP=1 -f tests/00_supabase_shim.sql -f migrations/0001_schema.sql -f migrations/0002_seed_menu.sql >/dev/null 2>&1
bash tests/02_concurrency.sh
