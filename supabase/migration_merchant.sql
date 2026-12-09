-- OPTIONAL: Merchant QR ("Scan & Pay Merchant"). Run once in Supabase > SQL Editor.
-- The app works without it. The Scan & Pay button only appears after this has been run.
-- It adds a second kind of loan: the member scans a merchant's UPI QR, signs the agreement up front,
-- and the owner pays the merchant directly. The member owes the bill plus the processing fee.
-- Nothing about existing cash loans changes.

alter table loans
 add column if not exists loan_type text not null default 'member_payout',
 add column if not exists merchant_name text,
 add column if not exists merchant_upi text;
alter table loans drop constraint if exists loans_loan_type_check;
alter table loans add constraint loans_loan_type_check check (loan_type in ('member_payout','merchant_qr'));

-- A merchant loan is signed when it is requested, so after approval it goes straight to "awaiting payout".
-- Cash loans take exactly the same path as before.
create or replace function _after_approval(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin select * into l from loans where id=lid;
 if free_pool()>=l.principal then
  if l.loan_type='merchant_qr' then
   update loans set status='awaiting_payout' where id=lid;
   perform _notify(l.member_id,'Payment approved','Your merchant payment of '||_inr(l.principal-l.disbursal_fee)||' was approved. The owner will pay '||coalesce(l.merchant_name,'the merchant')||'.');
   perform _notify(_owner_id(),'Pay merchant','Send '||_inr(l.principal-l.disbursal_fee)||' to '||coalesce(l.merchant_name,'the merchant'));
  else
   update loans set status='awaiting_signature' where id=lid;
   perform _notify(l.member_id,'Ready to sign','Your loan of '||_inr(l.principal)||' is ready to sign.');
  end if;
 else
  update loans set status='queued',queue_position=(select coalesce(max(queue_position),0)+1 from loans),
   queue_expires_at=now()+(cfg('queue_expiry_days')||' days')::interval where id=lid;
  perform _notify(l.member_id,'Request queued','The pool is short. Your request is queued for '||cfg('queue_expiry_days')||' days.');
 end if; end $$;

create or replace function run_queue() returns void language plpgsql security definer set search_path=public as $$
declare l loans;
begin for l in select * from loans where status='queued' order by queue_position loop
  if free_pool()>=l.principal then
   if l.loan_type='merchant_qr' then
    update loans set status='awaiting_payout' where id=l.id;
    perform _notify(l.member_id,'Payment approved','Funds are free. The owner will pay '||coalesce(l.merchant_name,'the merchant')||'.');
    perform _notify(_owner_id(),'Pay merchant','Send '||_inr(l.principal-l.disbursal_fee)||' to '||coalesce(l.merchant_name,'the merchant'));
   else
    update loans set status='awaiting_signature' where id=l.id;
    perform _notify(l.member_id,'Ready to sign','Funds are free. Your loan of '||_inr(l.principal)||' is ready to sign.');
   end if;
  end if; end loop; end $$;

-- bill = what the merchant must receive, in paise. The member owes bill + processing fee.
create or replace function request_and_sign_merchant_loan(bill bigint, m_upi text, m_name text, txt text, h text) returns bigint
language plpgsql security definer set search_path=public as $$
declare m profiles; lid bigint; auto boolean; f bigint; p bigint; mu text:=trim(m_upi); mn text:=trim(m_name);
begin perform pg_advisory_xact_lock(1);
 select * into m from profiles where id=auth.uid();
 if m.id is null or m.role<>'member' then raise exception 'Members only'; end if;
 if m.status<>'active' then raise exception 'Your account is %',m.status; end if;
 if exists(select 1 from loans where member_id=m.id and status in('pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted')) then raise exception 'You already have an active loan or request'; end if;
 if mu is null or mu !~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,48}$' then raise exception 'Enter a valid merchant UPI ID'; end if;
 if mn is null or length(mn)<1 or length(mn)>80 then mn:=mu; end if;
 if bill is null or bill<cfg('min_loan') then raise exception 'Minimum amount is %',_inr(cfg('min_loan')); end if;
 f:=round(bill*cfg('fee_rate_bps')/10000.0)::bigint; p:=bill+f;
 if p>m.current_limit then raise exception 'Above your limit of %',_inr(m.current_limit); end if;
 if txt is null or length(txt)<300 or length(txt)>20000 then raise exception 'Agreement text is missing'; end if;
 if h is null or h <> encode(sha256(convert_to(txt,'UTF8')),'hex') then raise exception 'Agreement fingerprint does not match'; end if;
 auto:=p*100<=m.current_limit*cfg('auto_approve_pct');
 insert into loans(member_id,principal,disbursal_fee,status,auto_approved,loan_type,merchant_name,merchant_upi,signed_at,signed_name,agreement_text,agreement_hash)
  values(m.id,p,f,'pending_owner_approval',auto,'merchant_qr',mn,mu,now(),m.full_name,txt,h) returning id into lid;
 if auto then perform _after_approval(lid);
 else perform _notify(_owner_id(),'Approval needed',m.full_name||' wants to pay '||mn||' '||_inr(bill)||' (owes '||_inr(p)||')'); end if;
 return lid; end $$;

-- Owner declines a merchant payout that has not been paid yet. No money has moved at that point.
create or replace function reject_payout(lid bigint) returns void language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 update loans set status='rejected' where id=lid and status='awaiting_payout' and loan_type='merchant_qr' returning member_id into mid;
 if mid is null then raise exception 'Cannot reject this payout'; end if;
 perform _audit('reject_payout','loans',lid::text);
 perform _notify(mid,'Payment rejected','The owner declined your merchant payment.');
 perform run_queue(); end $$;

revoke execute on function request_and_sign_merchant_loan(bigint,text,text,text,text), reject_payout(bigint) from public, anon;
grant execute on function request_and_sign_merchant_loan(bigint,text,text,text,text), reject_payout(bigint) to authenticated;
