-- EMERGER LOAN: run this whole file once in Supabase > SQL Editor.
-- BEFORE running: change CHANGE_ME@example.com below to the OWNER's login email.
create extension if not exists pg_cron;

create table app_config(key text primary key, value text not null);
insert into app_config values('owner_email','ritheshtechy@gmail.com');

create table settings(key text primary key, value bigint not null);
insert into settings values('fee_rate_bps',20),('late_fee_rate_bps_per_day',40),('term_days',30),('grace_days',7),
 ('late_fee_max_days',30),('start_limit',100000),('limit_step',100000),('auto_approve_pct',50),('min_loan',50000),('queue_expiry_days',7);
create function cfg(k text) returns bigint language sql stable as $$ select value from settings where key=k $$;

create table profiles(id uuid primary key references auth.users on delete cascade, full_name text not null, email text,
 upi_id text not null, role text not null default 'member' check(role in('owner','member')),
 status text not null default 'active' check(status in('active','suspended','blocked')),
 current_limit bigint not null default 100000, terms_accepted_at timestamptz default now(), created_at timestamptz default now());
create table invites(code text primary key, created_by uuid references profiles(id), expires_at timestamptz not null default now()+interval '7 days',
 used_by uuid references profiles(id), status text not null default 'open' check(status in('open','used','expired')), created_at timestamptz default now());
create table loans(id bigint generated always as identity primary key, member_id uuid not null references profiles(id),
 principal bigint not null check(principal>0), disbursal_fee bigint not null,
 status text not null check(status in('pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted','closed','rejected','cancelled','expired')),
 auto_approved boolean not null default false, queue_position bigint, queue_expires_at timestamptz, signed_at timestamptz,
 disbursed_at timestamptz, disbursal_utr text, due_date date, closed_at timestamptz, closed_on_time boolean,
 late_fee_paid bigint not null default 0, created_at timestamptz not null default now());
create table repayments(id bigint generated always as identity primary key, loan_id bigint not null references loans(id),
 member_id uuid not null references profiles(id), principal_paid bigint not null check(principal_paid>0), fee bigint not null,
 late_fee_paid bigint not null default 0, total_paid bigint not null, utr text, status text not null default 'pending' check(status in('pending','confirmed','rejected')),
 confirmed_at timestamptz, created_at timestamptz default now());
create table late_fees(loan_id bigint references loans(id), fee_date date, outstanding_principal bigint not null, amount bigint not null, primary key(loan_id,fee_date));
create table ledger_entries(id bigint generated always as identity primary key, account text not null check(account in('pool','revenue')),
 entry_type text not null, amount bigint not null, loan_id bigint, member_id uuid, note text, created_at timestamptz default now());
create table limit_history(id bigint generated always as identity primary key, member_id uuid, old_limit bigint, new_limit bigint, reason text, created_at timestamptz default now());
create table notifications(id bigint generated always as identity primary key, user_id uuid references profiles(id) on delete cascade,
 channel text default 'in_app', title text, body text, read_at timestamptz, created_at timestamptz default now());
create table audit_log(id bigint generated always as identity primary key, actor_id uuid, action text, target_table text, target_id text, details jsonb default '{}', created_at timestamptz default now());

create function no_mutate() returns trigger language plpgsql as $$ begin raise exception 'ledger is insert-only (insert a reversal instead)'; end $$;
create trigger ledger_ro before update or delete on ledger_entries for each row execute function no_mutate();

-- helpers
create function _today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function _inr(a bigint) returns text language sql immutable as $$ select '₹'||to_char(a/100.0,'FM999,999,990.00') $$;
create function is_owner() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from profiles where id=auth.uid() and role='owner') $$;
create function _owner_id() returns uuid language sql stable security definer set search_path=public as $$ select id from profiles where role='owner' limit 1 $$;
create function _need_owner() returns void language plpgsql stable security definer set search_path=public as $$ begin if not is_owner() then raise exception 'Owner only'; end if; end $$;
create function _notify(u uuid,t text,b text) returns void language sql security definer set search_path=public as $$ insert into notifications(user_id,title,body) select u,t,b where u is not null $$;
create function _notify_once(u uuid,t text,b text) returns void language sql security definer set search_path=public as $$
 insert into notifications(user_id,title,body) select u,t,b where u is not null and not exists(select 1 from notifications where user_id=u and title=t and body=b and (created_at at time zone 'Asia/Kolkata')::date=_today()) $$;
create function _audit(a text,t text,i text,d jsonb default '{}') returns void language sql security definer set search_path=public as $$ insert into audit_log(actor_id,action,target_table,target_id,details) values(auth.uid(),a,t,i,d) $$;
create function pool_bal() returns bigint language sql stable security definer set search_path=public as $$ select coalesce(sum(amount),0)::bigint from ledger_entries where account='pool' $$;
create function rev_bal() returns bigint language sql stable security definer set search_path=public as $$ select coalesce(sum(amount),0)::bigint from ledger_entries where account='revenue' $$;
create function out_p(lid bigint) returns bigint language sql stable security definer set search_path=public as $$
 select l.principal-coalesce((select sum(principal_paid) from repayments where loan_id=lid and status='confirmed'),0)::bigint from loans l where l.id=lid $$;
create function late_due(lid bigint) returns bigint language sql stable security definer set search_path=public as $$
 select (coalesce((select sum(amount) from late_fees where loan_id=lid),0)-l.late_fee_paid)::bigint from loans l where l.id=lid $$;
create function free_pool() returns bigint language sql stable security definer set search_path=public as $$
 select pool_bal()-coalesce((select sum(principal) from loans where status in('awaiting_signature','awaiting_payout')),0)::bigint $$;
create function ceiling_limit() returns bigint language sql stable security definer set search_path=public as $$
 select ((pool_bal()+coalesce((select sum(out_p(id)) from loans where status in('active','overdue','defaulted')),0))
  /greatest((select count(*) from profiles where role='member' and status='active'),1))::bigint $$;
create function owner_upi() returns text language sql stable security definer set search_path=public as $$ select upi_id from profiles where role='owner' limit 1 $$;
create function fund_summary() returns json language plpgsql stable security definer set search_path=public as $$
begin perform _need_owner();
 return json_build_object('pool',pool_bal(),'free',free_pool(),'revenue',rev_bal(),'ceiling',ceiling_limit(),
  'outstanding',coalesce((select sum(out_p(id)) from loans where status in('active','overdue','defaulted')),0),
  'fees',coalesce((select sum(amount) from ledger_entries where entry_type in('disbursal_fee','repayment_fee')),0),
  'late_fees',coalesce((select sum(amount) from ledger_entries where entry_type='late_fee'),0)); end $$;

-- row level security: members read only their own rows; all writes go through the functions below
alter table app_config enable row level security; alter table settings enable row level security; alter table profiles enable row level security;
alter table invites enable row level security; alter table loans enable row level security; alter table repayments enable row level security;
alter table late_fees enable row level security; alter table ledger_entries enable row level security; alter table limit_history enable row level security;
alter table notifications enable row level security; alter table audit_log enable row level security;
create policy s_sel on settings for select to authenticated using(true);
create policy p_sel on profiles for select to authenticated using(id=auth.uid() or is_owner());
create policy i_sel on invites for select to authenticated using(is_owner());
create policy l_sel on loans for select to authenticated using(member_id=auth.uid() or is_owner());
create policy r_sel on repayments for select to authenticated using(member_id=auth.uid() or is_owner());
create policy f_sel on late_fees for select to authenticated using(is_owner() or exists(select 1 from loans l where l.id=loan_id and l.member_id=auth.uid()));
create policy g_sel on ledger_entries for select to authenticated using(is_owner());
create policy h_sel on limit_history for select to authenticated using(member_id=auth.uid() or is_owner());
create policy n_sel on notifications for select to authenticated using(user_id=auth.uid());
create policy a_sel on audit_log for select to authenticated using(is_owner());

-- onboarding
create function claim_owner(nm text,upi text) returns void language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from profiles where role='owner') then raise exception 'Owner already exists'; end if;
 if lower(auth.jwt()->>'email')<>lower((select value from app_config where key='owner_email')) then raise exception 'This email is not the configured owner email'; end if;
 insert into profiles(id,full_name,email,upi_id,role,current_limit) values(auth.uid(),nm,auth.jwt()->>'email',upi,'owner',0); end $$;
create function create_invite() returns text language plpgsql security definer set search_path=public as $$
declare c text:=upper(substr(md5(random()::text||clock_timestamp()::text),1,8));
begin perform _need_owner(); insert into invites(code,created_by) values(c,auth.uid()); return c; end $$;
create function join_app(ic text,nm text,upi text) returns void language plpgsql security definer set search_path=public as $$
declare v invites;
begin
 if exists(select 1 from profiles where id=auth.uid()) then raise exception 'Already joined'; end if;
 select * into v from invites where code=upper(trim(ic)) for update;
 if v.code is null or v.status<>'open' or v.expires_at<now() then raise exception 'Invalid or expired invite code'; end if;
 insert into profiles(id,full_name,email,upi_id,current_limit) values(auth.uid(),nm,auth.jwt()->>'email',upi,cfg('start_limit'));
 update invites set status='used',used_by=auth.uid() where code=v.code;
 perform _notify(_owner_id(),'New member',nm||' joined'); end $$;

-- loan lifecycle
create function _after_approval(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin select * into l from loans where id=lid;
 if free_pool()>=l.principal then
  update loans set status='awaiting_signature' where id=lid;
  perform _notify(l.member_id,'Ready to sign','Your loan of '||_inr(l.principal)||' is ready to sign.');
 else
  update loans set status='queued',queue_position=(select coalesce(max(queue_position),0)+1 from loans),
   queue_expires_at=now()+(cfg('queue_expiry_days')||' days')::interval where id=lid;
  perform _notify(l.member_id,'Request queued','The pool is short. Your request is queued for '||cfg('queue_expiry_days')||' days.');
 end if; end $$;
create function request_loan(amt bigint) returns bigint language plpgsql security definer set search_path=public as $$
declare m profiles; lid bigint; auto boolean;
begin perform pg_advisory_xact_lock(1);
 select * into m from profiles where id=auth.uid();
 if m.id is null or m.role<>'member' then raise exception 'Members only'; end if;
 if m.status<>'active' then raise exception 'Your account is %',m.status; end if;
 if exists(select 1 from loans where member_id=m.id and status in('pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted')) then raise exception 'You already have an active loan or request'; end if;
 if amt<cfg('min_loan') then raise exception 'Minimum loan is %',_inr(cfg('min_loan')); end if;
 if amt>m.current_limit then raise exception 'Above your limit of %',_inr(m.current_limit); end if;
 auto:=amt*100<=m.current_limit*cfg('auto_approve_pct');
 insert into loans(member_id,principal,disbursal_fee,status,auto_approved)
  values(m.id,amt,round(amt*cfg('fee_rate_bps')/10000.0)::bigint,'pending_owner_approval',auto) returning id into lid;
 if auto then perform _after_approval(lid);
 else perform _notify(_owner_id(),'Approval needed',m.full_name||' requested '||_inr(amt)); end if;
 return lid; end $$;
create function approve_loan(lid bigint) returns void language plpgsql security definer set search_path=public as $$
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 if not exists(select 1 from loans where id=lid and status='pending_owner_approval') then raise exception 'Not awaiting approval'; end if;
 perform _audit('approve_loan','loans',lid::text); perform _after_approval(lid); end $$;
create function reject_loan(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin perform _need_owner();
 update loans set status='rejected' where id=lid and status in('pending_owner_approval','queued') returning member_id into mid;
 if mid is null then raise exception 'Cannot reject'; end if;
 perform _audit('reject_loan','loans',lid::text); perform _notify(mid,'Request rejected','Your loan request was rejected.'); end $$;
create function cancel_loan(lid bigint) returns void language plpgsql security definer set search_path=public as $$
begin update loans set status='cancelled' where id=lid and member_id=auth.uid() and status in('pending_owner_approval','queued');
 if not found then raise exception 'Cannot cancel'; end if; end $$;
create function sign_loan(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin update loans set status='awaiting_payout',signed_at=now() where id=lid and member_id=auth.uid() and status='awaiting_signature' returning * into l;
 if l.id is null then raise exception 'Nothing to sign'; end if;
 perform _notify(_owner_id(),'Pay out now','Send '||_inr(l.principal-l.disbursal_fee)||' to '||(select full_name from profiles where id=l.member_id)); end $$;
create function run_queue() returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin for l in select * from loans where status='queued' order by queue_position loop
  if free_pool()>=l.principal then update loans set status='awaiting_signature' where id=l.id;
   perform _notify(l.member_id,'Ready to sign','Funds are free. Your loan of '||_inr(l.principal)||' is ready to sign.'); end if; end loop; end $$;
create function queue_move(lid bigint,dir int) returns void language plpgsql security definer set search_path=public as $$
declare l loans; o loans;
begin perform _need_owner(); select * into l from loans where id=lid and status='queued';
 if l.id is null then return; end if;
 if dir<0 then select * into o from loans where status='queued' and queue_position<l.queue_position order by queue_position desc limit 1;
 else select * into o from loans where status='queued' and queue_position>l.queue_position order by queue_position limit 1; end if;
 if o.id is not null then update loans set queue_position=o.queue_position where id=l.id; update loans set queue_position=l.queue_position where id=o.id; end if; end $$;
create function mark_paid(lid bigint,utr text) returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 select * into l from loans where id=lid and status='awaiting_payout' for update;
 if l.id is null then raise exception 'Not awaiting payout'; end if;
 update loans set status='active',disbursed_at=now(),disbursal_utr=utr,due_date=_today()+cfg('term_days')::int where id=lid;
 insert into ledger_entries(account,entry_type,amount,loan_id,member_id,note) values('pool','disbursal',-l.principal,lid,l.member_id,utr),('revenue','disbursal_fee',l.disbursal_fee,lid,l.member_id,utr);
 perform _audit('mark_paid','loans',lid::text,jsonb_build_object('utr',utr));
 perform _notify(l.member_id,'Payout sent','You received '||_inr(l.principal-l.disbursal_fee)||'. Due in '||cfg('term_days')||' days.'); end $$;

-- repayments
create function submit_repayment(lid bigint,pa bigint,utr text) returns void language plpgsql security definer set search_path=public as $$
declare l loans; f bigint; lt bigint;
begin select * into l from loans where id=lid and member_id=auth.uid() and status in('active','overdue','defaulted');
 if l.id is null then raise exception 'No repayable loan'; end if;
 if pa<=0 or pa>out_p(lid) then raise exception 'Enter a principal between ₹0.01 and %',_inr(out_p(lid)); end if;
 if exists(select 1 from repayments where loan_id=lid and status='pending') then raise exception 'A repayment is already awaiting confirmation'; end if;
 f:=round(pa*cfg('fee_rate_bps')/10000.0)::bigint; lt:=late_due(lid);
 insert into repayments(loan_id,member_id,principal_paid,fee,late_fee_paid,total_paid,utr) values(lid,auth.uid(),pa,f,lt,pa+f+lt,utr);
 perform _notify(_owner_id(),'Confirm repayment',_inr(pa+f+lt)||' submitted, UTR '||coalesce(utr,'NA')); end $$;
create function confirm_repayment(rid bigint) returns void language plpgsql security definer set search_path=public as $$
declare r repayments; l loans; m profiles; nl bigint;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 select * into r from repayments where id=rid and status='pending' for update;
 if r.id is null then raise exception 'Not pending'; end if;
 select * into l from loans where id=r.loan_id for update;
 update repayments set status='confirmed',confirmed_at=now() where id=rid;
 update loans set late_fee_paid=late_fee_paid+r.late_fee_paid where id=l.id;
 insert into ledger_entries(account,entry_type,amount,loan_id,member_id) values('pool','repayment_principal',r.principal_paid,l.id,l.member_id),('revenue','repayment_fee',r.fee,l.id,l.member_id);
 if r.late_fee_paid>0 then insert into ledger_entries(account,entry_type,amount,loan_id,member_id) values('revenue','late_fee',r.late_fee_paid,l.id,l.member_id); end if;
 perform _audit('confirm_repayment','repayments',rid::text); perform _notify(l.member_id,'Repayment confirmed',_inr(r.total_paid)||' confirmed.');
 if out_p(l.id)=0 and late_due(l.id)=0 then
  update loans set status='closed',closed_at=now(),closed_on_time=(_today()<=l.due_date) where id=l.id;
  if _today()<=l.due_date then
   select * into m from profiles where id=l.member_id;
   nl:=least(m.current_limit+cfg('limit_step'),greatest(ceiling_limit(),m.current_limit));
   if nl>m.current_limit then update profiles set current_limit=nl where id=m.id;
    insert into limit_history(member_id,old_limit,new_limit,reason) values(m.id,m.current_limit,nl,'growth');
    perform _notify(m.id,'Limit raised','Your new limit is '||_inr(nl)); end if;
  else perform _notify(l.member_id,'Loan closed','Paid after the due date, so your limit was not raised.'); end if;
 end if;
 perform run_queue(); end $$;
create function reject_repayment(rid bigint) returns void language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin perform _need_owner(); update repayments set status='rejected' where id=rid and status='pending' returning member_id into mid;
 if mid is null then raise exception 'Not pending'; end if; perform _audit('reject_repayment','repayments',rid::text);
 perform _notify(mid,'Repayment rejected','Your repayment could not be verified. Please check the UTR.'); end $$;

-- pool, members
create function owner_cash(kind text,amt bigint) returns void language plpgsql security definer set search_path=public as $$
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 if amt<=0 then raise exception 'Enter an amount'; end if;
 if kind='topup' then insert into ledger_entries(account,entry_type,amount) values('pool','topup',amt);
 elsif kind='withdrawal' then if amt>free_pool() then raise exception 'Not enough free pool'; end if; insert into ledger_entries(account,entry_type,amount) values('pool','withdrawal',-amt);
 elsif kind='revenue_to_pool' then if amt>rev_bal() then raise exception 'Not enough revenue'; end if;
  insert into ledger_entries(account,entry_type,amount) values('revenue','revenue_to_pool',-amt),('pool','revenue_to_pool',amt);
 else raise exception 'Unknown kind'; end if;
 perform _audit(kind,'ledger_entries','',jsonb_build_object('amount',amt)); perform run_queue(); end $$;
create function set_limit(mid uuid,amt bigint) returns void language plpgsql security definer set search_path=public as $$
declare o bigint;
begin perform _need_owner(); select current_limit into o from profiles where id=mid and role='member';
 if o is null or amt<=0 then raise exception 'Invalid'; end if;
 update profiles set current_limit=amt where id=mid; insert into limit_history(member_id,old_limit,new_limit,reason) values(mid,o,amt,'override');
 perform _audit('set_limit','profiles',mid::text,jsonb_build_object('old',o,'new',amt)); perform _notify(mid,'Limit changed','Your limit is now '||_inr(amt)); end $$;
create function set_status(mid uuid,st text) returns void language plpgsql security definer set search_path=public as $$
begin perform _need_owner(); if st not in('active','suspended','blocked') then raise exception 'Invalid status'; end if;
 update profiles set status=st where id=mid and role='member'; perform _audit('set_status','profiles',mid::text,jsonb_build_object('status',st));
 perform _notify(mid,'Account '||st,'Your account status is now '||st||'.'); end $$;

-- daily job (idempotent): overdue, late fees, default, reminders, queue expiry
create function daily_job() returns void language plpgsql security definer set search_path=public as $$
declare l loans; t date:=_today(); g int:=cfg('grace_days'); mx int:=cfg('late_fee_max_days'); a bigint; n int;
begin
 if auth.uid() is not null and not is_owner() then raise exception 'Owner only'; end if;
 perform pg_advisory_xact_lock(1);
 for l in select * from loans where status='queued' and queue_expires_at<=now() loop
  update loans set status='expired' where id=l.id; perform _notify(l.member_id,'Request expired','Your queued request expired.'); end loop;
 for l in select * from loans where status in('active','overdue') loop
  if l.status='active' and t>l.due_date then update loans set status='overdue' where id=l.id; l.status:='overdue';
   perform _notify_once(l.member_id,'Loan overdue','Your loan is overdue. No fee until '||to_char(l.due_date+g+1,'DD Mon')||'.'); end if;
  if l.status='active' and (l.due_date-t) in(3,1) then perform _notify_once(l.member_id,'Due soon','Your loan of '||_inr(out_p(l.id))||' is due in '||(l.due_date-t)||' day(s).'); end if;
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
 perform run_queue(); end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function daily_job(),no_mutate() from authenticated;
grant execute on function daily_job() to authenticated; -- owner only inside; used by the "Run daily job now" button
alter publication supabase_realtime add table loans, repayments, late_fees, notifications, profiles, ledger_entries;

-- daily at midnight IST (18:30 UTC). If this line errors, enable pg_cron in Dashboard > Database > Extensions and run it alone.
select cron.schedule('emerger-daily','30 18 * * *','select public.daily_job()');
