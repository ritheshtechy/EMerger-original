#!/bin/bash
# usage: load.sh dbname  -> fresh test database: Supabase stand-in + schema + every migration (in order) + test clock
set -e; P="psql -h ${PGHOST:-/var/tmp/pgsim} -p ${PGPORT:-5544} -U ${PGUSER:-postgres} -v ON_ERROR_STOP=1 -q"
S=$(cd "$(dirname "$0")" && pwd); R=$S/../../../supabase
$P -c "drop database if exists $1 with (force)" -c "create database $1" >/dev/null
$P -d $1 -f $S/shim.sql >/dev/null
grep -v -e 'pg_cron' -e 'cron.schedule' $R/schema_v1.sql | $P -d $1 >/dev/null 2>&1
for f in migration_google_mobile migration_esign migration_processing_fee migration_fixes_v2 migration_settings; do $P -d $1 -f $R/$f.sql >/dev/null 2>&1; done
# test clock: tests move "today" forward by setting sim.clock.days
$P -d $1 -c "create schema sim; create table sim.clock(days int not null); insert into sim.clock values(0); grant usage on schema sim to anon, authenticated; grant select on sim.clock to anon, authenticated;
create or replace function _today() returns date language sql stable as \$\$ select ((now() at time zone 'Asia/Kolkata')::date + (select days from sim.clock)) \$\$;" >/dev/null
echo "loaded $1"
