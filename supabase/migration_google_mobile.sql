-- Run once in Supabase > SQL Editor, on top of schema v1.
-- Before: Authentication > Providers > enable Google; disable Email (OTP) so only Google can sign in.
-- The owner is the Google account whose email is app_config.owner_email (already set in schema v1).

-- 1. Mobile number = unique identity for every profile (10-digit Indian mobile)
alter table profiles add column if not exists mobile text;
alter table profiles drop constraint if exists profiles_mobile_chk;
alter table profiles add constraint profiles_mobile_chk check (mobile is null or mobile ~ '^[6-9][0-9]{9}$');
create unique index if not exists profiles_mobile_key on profiles(mobile);

-- 2. Is the signed-in Google account the configured owner account?
create or replace function is_owner_email() returns boolean language sql stable security definer set search_path=public as $$
 select lower(auth.jwt()->>'email')=lower((select value from app_config where key='owner_email')) $$;

create or replace function _chk_mobile(mob text) returns void language plpgsql security definer set search_path=public as $$
begin
 if mob is null or mob !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10 digit mobile number'; end if;
 if exists(select 1 from profiles where mobile=mob and id<>auth.uid()) then raise exception 'This mobile number is already registered'; end if; end $$;

-- 3. Onboarding functions now take the mobile number
drop function if exists claim_owner(text,text);
drop function if exists join_app(text,text,text);

create function claim_owner(nm text,upi text,mob text) returns void language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from profiles where role='owner') then raise exception 'Owner already exists'; end if;
 if not is_owner_email() then raise exception 'This Google account is not the owner account'; end if;
 perform _chk_mobile(mob);
 insert into profiles(id,full_name,email,upi_id,role,current_limit,mobile) values(auth.uid(),nm,auth.jwt()->>'email',upi,'owner',0,mob); end $$;

create function join_app(ic text,nm text,upi text,mob text) returns void language plpgsql security definer set search_path=public as $$
declare v invites;
begin
 if exists(select 1 from profiles where id=auth.uid()) then raise exception 'Already joined'; end if;
 if is_owner_email() then raise exception 'Use the owner setup for this account'; end if;
 perform _chk_mobile(mob);
 select * into v from invites where code=upper(trim(ic)) for update;
 if v.code is null or v.status<>'open' or v.expires_at<now() then raise exception 'Invalid or expired invite code'; end if;
 insert into profiles(id,full_name,email,upi_id,current_limit,mobile) values(auth.uid(),nm,auth.jwt()->>'email',upi,cfg('start_limit'),mob);
 update invites set status='used',used_by=auth.uid() where code=v.code;
 perform _notify(_owner_id(),'New member',nm||' joined'); end $$;

-- 4. For profiles created before this migration (no mobile yet)
create function set_my_mobile(mob text) returns void language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from profiles where id=auth.uid() and mobile is null) then raise exception 'Mobile number already set'; end if;
 perform _chk_mobile(mob); update profiles set mobile=mob where id=auth.uid(); end $$;

revoke execute on function is_owner_email(),_chk_mobile(text),claim_owner(text,text,text),join_app(text,text,text,text),set_my_mobile(text) from public, anon;
grant execute on function is_owner_email(),claim_owner(text,text,text),join_app(text,text,text,text),set_my_mobile(text) to authenticated;

-- 5. Table read access for logged-in users (row-level security still limits which rows).
--    Newer Supabase projects do not grant this automatically; without it the app shows a blank setup screen.
grant usage on schema public to anon, authenticated;
grant select on profiles, settings, invites, loans, repayments, late_fees, ledger_entries, limit_history, notifications, audit_log to authenticated;

-- 6. owner_info(): the app uses it to show members the owner's name and UPI ID when repaying.
create or replace function owner_info() returns json language sql stable security definer set search_path=public as $$
 select json_build_object('name',full_name,'upi_id',upi_id) from profiles where role='owner' limit 1 $$;
revoke execute on function owner_info() from public, anon;
grant execute on function owner_info() to authenticated;

-- 7. Invite codes from a cryptographic random source (48 bits) instead of md5(random()).
create or replace function create_invite() returns text language plpgsql security definer set search_path=public,extensions as $$
declare c text:=upper(encode(gen_random_bytes(6),'hex'));
begin perform _need_owner(); insert into invites(code,created_by) values(c,auth.uid()); return c; end $$;
revoke execute on function create_invite() from public, anon;
grant execute on function create_invite() to authenticated;
