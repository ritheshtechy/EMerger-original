-- Web push: deliver notifications to a phone or computer even when the app is closed.
-- Run once in Supabase > SQL Editor, after migration_notifications.sql. Safe to run twice.
-- Also needed (see supabase/functions/send-push/README.md): the send-push Edge Function, its secrets,
-- and the two app_config rows (push_url, push_secret). Until those exist this migration changes nothing visible.

create extension if not exists pg_net;

-- 1. One row per browser/phone that turned on device alerts.
create table if not exists push_subscriptions(
 id bigint generated always as identity primary key,
 user_id uuid not null references profiles(id) on delete cascade,
 endpoint text not null unique,
 p256dh text not null, auth text not null, user_agent text,
 created_at timestamptz not null default now());
create index if not exists push_subscriptions_user_idx on push_subscriptions(user_id);
alter table push_subscriptions enable row level security;
drop policy if exists ps_sel on push_subscriptions;
create policy ps_sel on push_subscriptions for select to authenticated using(user_id=auth.uid());
grant select on push_subscriptions to authenticated;

-- 2. Save or remove this device. An endpoint belongs to whoever registered it last (shared phone).
create or replace function save_push_sub(ep text, p text, a text, ua text default null) returns void language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null or not exists(select 1 from profiles where id=auth.uid()) then raise exception 'Not signed in'; end if;
 if ep is null or ep !~ '^https://' or length(ep)>1000 or p is null or a is null or length(p)>200 or length(a)>100 then raise exception 'Invalid subscription'; end if;
 insert into push_subscriptions(user_id,endpoint,p256dh,auth,user_agent) values(auth.uid(),ep,p,a,left(ua,200))
 on conflict (endpoint) do update set user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,user_agent=excluded.user_agent;
end $$;
create or replace function delete_push_sub(ep text) returns void language sql security definer set search_path=public as $$
 delete from push_subscriptions where endpoint=ep and user_id=auth.uid() $$;
revoke execute on function save_push_sub(text,text,text,text), delete_push_sub(text) from public, anon;
grant execute on function save_push_sub(text,text,text,text), delete_push_sub(text) to authenticated;

-- 3. After a notification is stored, ask the Edge Function to push it. Never blocks or breaks the real action:
--    no config, no subscriptions, or any error means we simply skip the push.
create or replace function _push_notify() returns trigger language plpgsql security definer set search_path=public as $$
declare u text; s text;
begin
 select value into u from app_config where key='push_url';
 select value into s from app_config where key='push_secret';
 if u is null or s is null or new.user_id is null then return new; end if;
 if not exists(select 1 from push_subscriptions where user_id=new.user_id) then return new; end if;
 perform net.http_post(url:=u, headers:=jsonb_build_object('Content-Type','application/json','x-push-secret',s),
  body:=jsonb_build_object('user_id',new.user_id,'id',new.id,'title',new.title,'body',new.body), timeout_milliseconds:=3000);
 return new;
exception when others then return new; end $$;
revoke execute on function _push_notify() from public, anon, authenticated;
drop trigger if exists notifications_push on notifications;
create trigger notifications_push after insert on notifications for each row execute function _push_notify();
