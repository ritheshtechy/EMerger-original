create role anon nologin; create role authenticated nologin;
create schema auth; create schema extensions;
create extension pgcrypto schema extensions;
create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('sim.uid',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('email',nullif(current_setting('sim.email',true),'')) $$;
grant usage on schema auth to anon,authenticated; grant execute on all functions in schema auth to anon,authenticated;
create publication supabase_realtime;
