-- Bug fixes found by the 100-simulation test run. Run once in Supabase > SQL Editor, after all earlier migrations.
-- 1. Two repayments submitted at the same moment could both be accepted and confirmed (loan over-repaid, pool overstated).
-- 2. A late fee added between "submit" and "confirm" left the loan at principal 0 with a fee the member could not pay;
--    the daily job then kept adding 0-rupee late fees and finally defaulted the loan and suspended the member.
-- 3. A loan waiting for the member's signature never expired and could not be cancelled, so it reserved the pool for ever.
-- 4. The owner could approve or pay out a loan for a member who had been suspended or blocked.

-- (2) allow a repayment that only clears late fees (principal 0)
alter table repayments drop constraint if exists repayments_principal_paid_check;
alter table repayments add constraint repayments_principal_paid_check check (principal_paid>=0);
alter table repayments drop constraint if exists repayments_total_paid_pos;
alter table repayments add constraint repayments_total_paid_pos check (total_paid>0) not valid;

-- (3) when a loan became ready to sign, so the daily job can expire it
alter table loans add column if not exists ready_at timestamptz;
update loans set ready_at=now() where status='awaiting_signature' and ready_at is null;

create or replace function _after_approval(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin select * into l from loans where id=lid;
 if free_pool()>=l.principal then
  update loans set status='awaiting_signature',ready_at=now() where id=lid;
  perform _notify(l.member_id,'Ready to sign','Your loan of '||_inr(l.principal)||' is ready to sign within '||cfg('queue_expiry_days')||' days.');
 else
  update loans set status='queued',queue_position=(select coalesce(max(queue_position),0)+1 from loans),
   queue_expires_at=now()+(cfg('queue_expiry_days')||' days')::interval where id=lid;
  perform _notify(l.member_id,'Request queued','The pool is short. Your request is queued for '||cfg('queue_expiry_days')||' days.');
 end if; end $$;

create or replace function run_queue() returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin for l in select q.* from loans q join profiles p on p.id=q.member_id where q.status='queued' and p.status='active' order by q.queue_position loop
  if free_pool()>=l.principal then update loans set status='awaiting_signature',ready_at=now() where id=l.id;
   perform _notify(l.member_id,'Ready to sign','Funds are free. Your loan of '||_inr(l.principal)||' is ready to sign.'); end if; end loop; end $$;

-- (4) only active members can be approved or paid out
create or replace function approve_loan(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare st text;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 if not exists(select 1 from loans where id=lid and status='pending_owner_approval') then raise exception 'Not awaiting approval'; end if;
 select p.status into st from loans l join profiles p on p.id=l.member_id where l.id=lid;
 if st<>'active' then raise exception 'Member account is %, reject the request instead',st; end if;
 perform _audit('approve_loan','loans',lid::text); perform _after_approval(lid); end $$;

create or replace function mark_paid(lid bigint,utr text) returns void language plpgsql security definer set search_path=public as $$
declare l loans; st text;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 select * into l from loans where id=lid and status='awaiting_payout' for update;
 if l.id is null then raise exception 'Not awaiting payout'; end if;
 select status into st from profiles where id=l.member_id;
 if st<>'active' then raise exception 'Member account is %, cancel this loan instead of paying it out',st; end if;
 update loans set status='active',disbursed_at=now(),disbursal_utr=utr,due_date=_today()+cfg('term_days')::int where id=lid;
 insert into ledger_entries(account,entry_type,amount,loan_id,member_id,note) values('pool','disbursal',-l.principal,lid,l.member_id,utr),('revenue','disbursal_fee',l.disbursal_fee,lid,l.member_id,utr);
 perform _audit('mark_paid','loans',lid::text,jsonb_build_object('utr',utr));
 perform _notify(l.member_id,'Payout sent','You received '||_inr(l.principal-l.disbursal_fee)||'. Due in '||cfg('term_days')||' days.'); end $$;

-- (3) member may cancel before payout starts; owner may reject anything not yet paid out
create or replace function cancel_loan(lid bigint) returns void language plpgsql security definer set search_path=public as $$
begin perform pg_advisory_xact_lock(1);
 update loans set status='cancelled' where id=lid and member_id=auth.uid() and status in('pending_owner_approval','queued','awaiting_signature');
 if not found then raise exception 'Cannot cancel'; end if; perform run_queue(); end $$;

create or replace function reject_loan(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 update loans set status='rejected' where id=lid and status in('pending_owner_approval','queued','awaiting_signature','awaiting_payout') returning member_id into mid;
 if mid is null then raise exception 'Cannot reject'; end if;
 perform _audit('reject_loan','loans',lid::text); perform _notify(mid,'Request rejected','Your loan request was rejected.'); perform run_queue(); end $$;

-- (1)+(2) serialise repayments; allow late-fee-only payments
create or replace function submit_repayment(lid bigint,pa bigint,utr text) returns void language plpgsql security definer set search_path=public as $$
declare l loans; lt bigint; op bigint;
begin perform pg_advisory_xact_lock(1);
 select * into l from loans where id=lid and member_id=auth.uid() and status in('active','overdue','defaulted') for update;
 if l.id is null then raise exception 'No repayable loan'; end if;
 op:=out_p(lid); lt:=late_due(lid);
 if pa is null or pa<0 or pa>op or (pa=0 and op>0) then raise exception 'Enter a principal between ₹0.01 and %',_inr(op); end if;
 if pa+lt<=0 then raise exception 'Nothing to pay'; end if;
 if exists(select 1 from repayments where loan_id=lid and status='pending') then raise exception 'A repayment is already awaiting confirmation'; end if;
 insert into repayments(loan_id,member_id,principal_paid,fee,late_fee_paid,total_paid,utr) values(lid,auth.uid(),pa,0,lt,pa+lt,utr);
 perform _notify(_owner_id(),'Confirm repayment',_inr(pa+lt)||' submitted, UTR '||coalesce(utr,'NA')); end $$;

create or replace function confirm_repayment(rid bigint) returns void language plpgsql security definer set search_path=public as $$
declare r repayments; l loans; m profiles; nl bigint;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 select * into r from repayments where id=rid and status='pending' for update;
 if r.id is null then raise exception 'Not pending'; end if;
 select * into l from loans where id=r.loan_id for update;
 if r.principal_paid>out_p(l.id) then raise exception 'This repayment is more than the loan still owes (%). Reject it.',_inr(out_p(l.id)); end if;
 if r.late_fee_paid>late_due(l.id) then raise exception 'This repayment pays more late fees than are owed. Reject it.'; end if;
 update repayments set status='confirmed',confirmed_at=now() where id=rid;
 update loans set late_fee_paid=late_fee_paid+r.late_fee_paid where id=l.id;
 if r.principal_paid>0 then insert into ledger_entries(account,entry_type,amount,loan_id,member_id) values('pool','repayment_principal',r.principal_paid,l.id,l.member_id); end if;
 if r.fee>0 then insert into ledger_entries(account,entry_type,amount,loan_id,member_id) values('revenue','repayment_fee',r.fee,l.id,l.member_id); end if;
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
 elsif out_p(l.id)=0 then
  perform _notify(l.member_id,'Late fee still due','Principal is fully repaid. Please pay the remaining late fee of '||_inr(late_due(l.id))||' to close the loan.');
 end if;
 perform run_queue(); end $$;

-- (2)+(3) daily job: no late fees or default once principal is repaid; expire unsigned loans
create or replace function daily_job() returns void language plpgsql security definer set search_path=public as $$
declare l loans; t date:=_today(); g int:=cfg('grace_days'); mx int:=cfg('late_fee_max_days'); a bigint; n int; op bigint;
begin
 if auth.uid() is not null and not is_owner() then raise exception 'Owner only'; end if;
 perform pg_advisory_xact_lock(1);
 for l in select * from loans where status='queued' and queue_expires_at<=now() loop
  update loans set status='expired' where id=l.id; perform _notify(l.member_id,'Request expired','Your queued request expired.'); end loop;
 for l in select * from loans where status='awaiting_signature' and coalesce(ready_at,created_at)<=now()-(cfg('queue_expiry_days')||' days')::interval loop
  update loans set status='expired' where id=l.id; perform _notify(l.member_id,'Request expired','You did not sign in time, so your loan request expired.'); end loop;
 for l in select * from loans where status in('active','overdue') loop
  op:=out_p(l.id);
  if l.status='active' and t>l.due_date then update loans set status='overdue' where id=l.id; l.status:='overdue';
   perform _notify_once(l.member_id,'Loan overdue','Your loan is overdue. No fee until '||to_char(l.due_date+g+1,'DD Mon')||'.'); end if;
  if l.status='active' and (l.due_date-t) in(3,1) then perform _notify_once(l.member_id,'Due soon','Your loan of '||_inr(op)||' is due in '||(l.due_date-t)||' day(s).'); end if;
  if l.status='overdue' and op>0 then
   if t>l.due_date+g+mx then
    update loans set status='defaulted' where id=l.id; update profiles set status='suspended' where id=l.member_id;
    perform _notify(l.member_id,'Loan defaulted','Your account is suspended. Please contact the owner.'); perform _notify(_owner_id(),'Default','A member loan has defaulted.');
   elsif t>l.due_date+g then
    a:=round(op*cfg('late_fee_rate_bps_per_day')/10000.0)::bigint;
    if a>0 then
     insert into late_fees(loan_id,fee_date,outstanding_principal,amount) values(l.id,t,op,a) on conflict do nothing;
     get diagnostics n=row_count;
     if n>0 then perform _notify(l.member_id,'Late fee added','A late fee of '||_inr(a)||' was added today.'); end if;
    end if;
   end if; end if;
 end loop;
 perform run_queue(); end $$;

-- Clean up loans already hit by bug (2): drop 0-rupee late fee rows.
delete from late_fees where amount<=0;

-- (5) internal helpers were executable by every signed-in member (schema v1 granted all functions).
--     A member could call _after_approval() on their own request to skip owner approval, or _notify()/_audit() to fake messages.
revoke execute on function _after_approval(bigint), run_queue(), _notify(uuid,text,text), _notify_once(uuid,text,text),
 _audit(text,text,text,jsonb), _chk_mobile(text), no_mutate() from public, anon, authenticated;

revoke execute on function approve_loan(bigint), mark_paid(bigint,text), cancel_loan(bigint), reject_loan(bigint),
 submit_repayment(bigint,bigint,text), confirm_repayment(bigint), daily_job() from public, anon;
grant execute on function approve_loan(bigint), mark_paid(bigint,text), cancel_loan(bigint), reject_loan(bigint),
 submit_repayment(bigint,bigint,text), confirm_repayment(bigint), daily_job() to authenticated;
