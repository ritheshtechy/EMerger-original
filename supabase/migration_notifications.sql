-- Notification center: categories, per-user preferences, read tracking, and more reminders.
-- Run once in Supabase > SQL Editor, after the earlier migrations. Safe to run twice.

-- 1. Category on every notification, and preferences on every profile.
alter table notifications add column if not exists category text not null default 'general';
alter table profiles add column if not exists notif_prefs jsonb not null default '{}'::jsonb;

-- 2. Which category a notification belongs to (by its title).
create or replace function _notif_cat(t text) returns text language sql immutable as $$
 select case t
  when 'Ready to sign' then 'loan' when 'Request queued' then 'loan' when 'Request rejected' then 'loan'
  when 'Request expired' then 'loan' when 'Payout sent' then 'loan' when 'Loan closed' then 'loan'
  when 'Repayment confirmed' then 'repayment' when 'Repayment rejected' then 'repayment'
  when 'Due soon' then 'reminder' when 'Sign your loan' then 'reminder'
  when 'Loan overdue' then 'alert' when 'Late fee added' then 'alert' when 'Loan defaulted' then 'alert' when 'Default' then 'alert'
  when 'Limit raised' then 'account' when 'Limit changed' then 'account'
  when 'Approval needed' then 'action' when 'Pay out now' then 'action' when 'Confirm repayment' then 'action'
  when 'Daily summary' then 'action' when 'New member' then 'action'
  else case when t like 'Account %' then 'account' else 'general' end end $$;

-- 3. Set the category on insert, and skip categories the user switched off.
--    'alert' (overdue, late fee, default) can never be switched off.
create or replace function _notif_gate() returns trigger language plpgsql security definer set search_path=public as $$
declare pr jsonb;
begin
 new.category:=_notif_cat(new.title);
 if new.category not in ('alert','general') then
  select notif_prefs into pr from profiles where id=new.user_id;
  if pr is not null and (pr->>new.category)='false' then return null; end if;
 end if;
 return new; end $$;
drop trigger if exists notifications_gate on notifications;
create trigger notifications_gate before insert on notifications for each row execute function _notif_gate();

update notifications set category=_notif_cat(title) where category='general';

-- 4. Mark notifications as read (own rows only). No ids means all of them.
create or replace function mark_notifications_read(ids bigint[] default null) returns void language sql security definer set search_path=public as $$
 update notifications set read_at=now() where user_id=auth.uid() and read_at is null and (ids is null or id=any(ids)) $$;

-- 5. Save the category switches.
create or replace function set_notif_prefs(p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare k text; r jsonb:='{}'::jsonb;
begin
 foreach k in array array['loan','repayment','reminder','account','action'] loop
  r:=r||jsonb_build_object(k,coalesce((p->>k)::boolean,true)); end loop;
 update profiles set notif_prefs=r where id=auth.uid(); end $$;

revoke execute on function mark_notifications_read(bigint[]), set_notif_prefs(jsonb), _notif_cat(text), _notif_gate() from public, anon;
grant execute on function mark_notifications_read(bigint[]), set_notif_prefs(jsonb) to authenticated;

-- 6. Daily job: also remind on the due date, remind members to sign, and send the owner a daily summary.
create or replace function daily_job() returns void language plpgsql security definer set search_path=public as $$
declare l loans; t date:=_today(); g int:=cfg('grace_days'); mx int:=cfg('late_fee_max_days'); a bigint; n int; pa int; pp int; pr int;
begin
 if auth.uid() is not null and not is_owner() then raise exception 'Owner only'; end if;
 perform pg_advisory_xact_lock(1);
 for l in select * from loans where status='queued' and queue_expires_at<=now() loop
  update loans set status='expired' where id=l.id; perform _notify(l.member_id,'Request expired','Your queued request expired.'); end loop;
 for l in select * from loans where status='awaiting_signature' and created_at<now()-interval '1 day' loop
  perform _notify_once(l.member_id,'Sign your loan','Your loan of '||_inr(l.principal)||' is waiting for your signature.'); end loop;
 for l in select * from loans where status in('active','overdue') loop
  if l.status='active' and t>l.due_date then update loans set status='overdue' where id=l.id; l.status:='overdue';
   perform _notify_once(l.member_id,'Loan overdue','Your loan is overdue. No fee until '||to_char(l.due_date+g+1,'DD Mon')||'.'); end if;
  if l.status='active' and (l.due_date-t) in(3,1,0) then
   perform _notify_once(l.member_id,'Due soon',case when l.due_date=t then 'Your loan of '||_inr(out_p(l.id))||' is due today.'
    else 'Your loan of '||_inr(out_p(l.id))||' is due in '||(l.due_date-t)||' day(s).' end); end if;
  if l.status='overdue' then
   if t>l.due_date+g+mx then
    update loans set status='defaulted' where id=l.id; update profiles set status='suspended' where id=l.member_id;
    perform _notify(l.member_id,'Loan defaulted','Your account is suspended. Please contact the owner.'); perform _notify(_owner_id(),'Default','A member loan has defaulted.');
   elsif t>l.due_date+g then
    a:=round(out_p(l.id)*cfg('late_fee_rate_bps_per_day')/10000.0)::bigint;
    insert into late_fees(loan_id,fee_date,outstanding_principal,amount) values(l.id,t,out_p(l.id),a) on conflict do nothing;
    get diagnostics n=row_count;
    if n>0 then perform _notify(l.member_id,'Late fee added','A late fee of '||_inr(a)||' was added today.'); end if;
   end if; end if;
 end loop;
 select count(*) into pa from loans where status='pending_owner_approval';
 select count(*) into pp from loans where status='awaiting_payout';
 select count(*) into pr from repayments where status='pending';
 if pa+pp+pr>0 then
  perform _notify_once(_owner_id(),'Daily summary',pa||' approval(s), '||pp||' payout(s) and '||pr||' repayment(s) need your attention.'); end if;
 perform run_queue(); end $$;
revoke execute on function daily_job() from public, anon;
grant execute on function daily_job() to authenticated;
