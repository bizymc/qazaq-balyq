#!/bin/bash
# ТЕСТ 7 — параллельные операции. 60 одновременных подключений работают с одним продуктом:
# 50 расходов по 1 кг при остатке 30 кг + 20 приходов по 0,5 кг.
# Ожидание: ни одного ухода в минус, итог = сумма журнала, ничего не потеряно.
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-5433} -U postgres -d qb -qtA"
U='00000000-0000-0000-0000-00000000000b'
$P -c "insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000a','owner@qb.local'),('$U','aidos@qb.local')" >/dev/null
$P -c "select public.bootstrap_owner('owner@qb.local','owner','Владелец')" >/dev/null
$P -c "insert into public.profiles (id,login,full_name,current_location_id) values ('$U','aidos','Айдос',1)" >/dev/null
AS="set role authenticated; select set_config('request.jwt.claim.sub','$U',false);"
PID=$($P -c "select id from public.products where name='Сом'")
$P -c "$AS select public.op_receipt(gen_random_uuid(),1::smallint,'$PID',30,'kg',null,null,null)" >/dev/null
rm -f /tmp/qb_res; for i in $(seq 1 50); do
  ( $P -c "$AS select public.op_expense(gen_random_uuid(),1::smallint,'$PID',1,'kg','writeoff',null)" >/dev/null 2>&1 && echo EXP_OK >> /tmp/qb_res || echo EXP_FAIL >> /tmp/qb_res ) &
done
for i in $(seq 1 20); do
  ( $P -c "$AS select public.op_receipt(gen_random_uuid(),1::smallint,'$PID',0.5,'kg',null,null,null)" >/dev/null 2>&1 && echo REC_OK >> /tmp/qb_res || echo REC_FAIL >> /tmp/qb_res ) &
done
wait
EO=$(grep -c EXP_OK /tmp/qb_res); RO=$(grep -c REC_OK /tmp/qb_res); RF=$(grep -c REC_FAIL /tmp/qb_res)
BAL=$($P -c "select qty from public.stock_balances where product_id='$PID' and location_id=1")
SUM=$($P -c "select sum(qty) from public.stock_movements where product_id='$PID' and location_id=1")
EXP=$(python3 -c "print(f'{30 - $EO + 0.5*$RO:.3f}')")
echo "Успешных расходов: $EO из 50, приходов: $RO из 20 (ошибок приходов: $RF)"
echo "Остаток: $BAL | Сумма журнала: $SUM | Ожидалось: $EXP"
if [ "$BAL" == "$SUM" ] && [ "$BAL" == "$EXP" ] && [ "$RF" == "0" ] && python3 -c "import sys; sys.exit(0 if float('$BAL')>=0 else 1)"; then
  echo "OK: Тест 7: параллельные операции посчитаны верно, минуса нет, данные не потеряны"
else echo "ТЕСТ 7 НЕ ПРОЙДЕН"; exit 1; fi
