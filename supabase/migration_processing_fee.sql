-- Business change: one 5% processing fee, deducted at payout. No fee on repayment.
-- Example: loan of Rs 1,000 -> member receives Rs 950 and repays Rs 1,000.
-- Late fees are unchanged. Run once in Supabase > SQL Editor, after the earlier migrations.

-- 1. Processing fee = 5% of principal (stored in basis points; 500 = 5%).
--    request_loan already stores this on each loan as disbursal_fee, so loans already created keep their old fee.
update settings set value=500 where key='fee_rate_bps';

-- 2. Repayments no longer carry a fee.
create or replace function submit_repayment(lid bigint,pa bigint,utr text) returns void language plpgsql security definer set search_path=public as $$
declare l loans; lt bigint;
begin select * into l from loans where id=lid and member_id=auth.uid() and status in('active','overdue','defaulted');
 if l.id is null then raise exception 'No repayable loan'; end if;
 if pa<=0 or pa>out_p(lid) then raise exception 'Enter a principal between ₹0.01 and %',_inr(out_p(lid)); end if;
 if exists(select 1 from repayments where loan_id=lid and status='pending') then raise exception 'A repayment is already awaiting confirmation'; end if;
 lt:=late_due(lid);
 insert into repayments(loan_id,member_id,principal_paid,fee,late_fee_paid,total_paid,utr) values(lid,auth.uid(),pa,0,lt,pa+lt,utr);
 perform _notify(_owner_id(),'Confirm repayment',_inr(pa+lt)||' submitted, UTR '||coalesce(utr,'NA')); end $$;

-- 3. Do not write a zero-amount fee line to the ledger on every repayment.
create or replace function confirm_repayment(rid bigint) returns void language plpgsql security definer set search_path=public as $$
declare r repayments; l loans; m profiles; nl bigint;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 select * into r from repayments where id=rid and status='pending' for update;
 if r.id is null then raise exception 'Not pending'; end if;
 select * into l from loans where id=r.loan_id for update;
 update repayments set status='confirmed',confirmed_at=now() where id=rid;
 update loans set late_fee_paid=late_fee_paid+r.late_fee_paid where id=l.id;
 insert into ledger_entries(account,entry_type,amount,loan_id,member_id) values('pool','repayment_principal',r.principal_paid,l.id,l.member_id);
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
 end if;
 perform run_queue(); end $$;

revoke execute on function submit_repayment(bigint,bigint,text), confirm_repayment(bigint) from public, anon;
grant execute on function submit_repayment(bigint,bigint,text), confirm_repayment(bigint) to authenticated;
