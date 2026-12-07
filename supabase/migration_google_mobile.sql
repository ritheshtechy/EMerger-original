-- Run once in Supabase SQL editor, AFTER enabling the Google provider
-- (Authentication > Providers > Google) and disabling the Email provider.

-- 1. The owner Google account (the email that is in schema v1). EDIT THE EMAIL.
create table if not exists app_owner(email text primary key);
insert into app_owner(email) values (lower('OWNER_EMAIL_FROM_SCHEMA_V1@gmail.com')) on conflict do nothing;
alter table app_owner enable row level security;   -- no policies: not readable from the client

-- 2. Mobile number = unique identity for every profile
alter table profiles add column if not exists mobile text;
create unique index if not exists profiles_mobile_key on profiles(mobile);
alter table profiles drop constraint if exists profiles_mobile_chk;
alter table profiles add constraint profiles_mobile_chk check (mobile is null or mobile ~ '^[6-9][0-9]{9}$');

-- 3. Tells the client whether the signed-in Google account is the owner account
create or replace function is_owner_email() returns boolean
language sql security definer set search_path=public as $$
  select exists(select 1 from app_owner where email = lower(auth.jwt()->>'email')) $$;
grant execute on function is_owner_email() to authenticated;

-- 4. Wrap the existing RPCs so the mobile is mandatory and written in the same transaction
alter function join_app(text,text,text)   rename to join_app_v1;
alter function claim_owner(text,text)     rename to claim_owner_v1;
revoke execute on function join_app_v1(text,text,text) from public, anon, authenticated;
revoke execute on function claim_owner_v1(text,text)   from public, anon, authenticated;

create function join_app(ic text, nm text, upi text, mob text) returns text
language plpgsql security definer set search_path=public as $$
declare r text;
begin
  if mob !~ '^[6-9][0-9]{9}$' then return 'Invalid mobile number'; end if;
  if exists(select 1 from profiles where mobile=mob) then return 'This mobile number is already registered'; end if;
  if is_owner_email() then return 'Use the owner setup for this account'; end if;
  r := join_app_v1(ic,nm,upi);
  if r='ok' then update profiles set mobile=mob where id=auth.uid(); end if;
  return r;
end $$;

create function claim_owner(nm text, upi text, mob text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not is_owner_email() then raise exception 'This Google account is not the owner account'; end if;
  if mob !~ '^[6-9][0-9]{9}$' then raise exception 'Invalid mobile number'; end if;
  if exists(select 1 from profiles where mobile=mob) then raise exception 'This mobile number is already registered'; end if;
  perform claim_owner_v1(nm,upi);
  update profiles set mobile=mob where id=auth.uid();
end $$;
grant execute on function join_app(text,text,text,text), claim_owner(text,text,text) to authenticated;
