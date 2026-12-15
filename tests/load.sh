#!/bin/bash
# usage: load.sh dbname  -> fresh db with shim + schema + migrations (in order) + sim clock
set -e; P="psql -h ${PGHOST:-/var/tmp/pgsim} -p ${PGPORT:-5544} -U postgres -v ON_ERROR_STOP=1 -q"
S=$(cd "$(dirname "$0")" && pwd); R=$S/../supabase
$P -c "drop database if exists $1" -c "create database $1" >/dev/null
$P -d $1 -f $S/shim.sql 2>/dev/null || $P -d $1 -c "create schema auth; create schema extensions; create extension pgcrypto schema extensions; create table auth.users(id uuid primary key, email text); create function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('sim.uid',true),'')::uuid \$\$; create function auth.jwt() returns jsonb language sql stable as \$\$ select jsonb_build_object('email',nullif(current_setting('sim.email',true),'')) \$\$; grant usage on schema auth to anon,authenticated; grant execute on all functions in schema auth to anon,authenticated; create publication supabase_realtime;"
# Supabase opens every new table and function to anon/authenticated by default; do the same so the tests prove the SQL closes them
$P -d $1 -c "grant usage on schema public to anon, authenticated; alter default privileges in schema public grant all on tables to anon, authenticated; alter default privileges in schema public grant all on functions to anon, authenticated; alter default privileges in schema public grant all on sequences to anon, authenticated;"
grep -v -e 'pg_cron' -e 'cron.schedule' $R/schema_v1.sql | $P -d $1
for f in migration_google_mobile migration_esign migration_processing_fee migration_fixes_v2 migration_settings migration_bonds migration_v2_fund_pay migration_security_v1; do $P -d $1 -f $R/$f.sql; done
# simulated clock: sim.days shifts "today" and now() used for due dates
$P -d $1 -c "create or replace function _today() returns date language sql stable as \$\$ select ((now() at time zone 'Asia/Kolkata')::date + coalesce(nullif(current_setting('sim.days',true),''),'0')::int) \$\$;"
