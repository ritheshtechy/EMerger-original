-- EMERGER SECURITY v1: run once in Supabase > SQL Editor, after migration_v2_fund_pay.sql.
-- 1. App users (anon, authenticated) can only READ tables (still limited by row-level security). Every write goes
--    through the checked functions. Supabase grants INSERT/UPDATE/DELETE/TRUNCATE by default; TRUNCATE ignores RLS.
-- 2. Loan and Fund agreements are written by the server. A member can sign only the exact server text.
-- 3. A member's UTR must be 12 digits and not already used for another payment.
-- 4. UPI IDs are checked when someone joins; the owner's UPI ID is shown only to members.

-- 1. Table privileges -------------------------------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon, authenticated;
revoke all on all tables in schema public from anon;
revoke usage, update on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke insert, update, delete, truncate, references, trigger on tables from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from public, anon;

-- 2. Agreements written by the server ---------------------------------------------------------------------------
-- Rs 1,23,456.78 (Indian grouping, always 2 decimals)
create or replace function _rs(p bigint) returns text language plpgsql immutable set search_path=public as $$
declare s text:=(abs(p)/100)::text; h text; t text;
begin
 if length(s)>3 then h:=left(s,length(s)-3); t:=right(s,3);
  while length(h)>2 loop t:=right(h,2)||','||t; h:=left(h,length(h)-2); end loop; s:=h||','||t; end if;
 return 'Rs '||case when p<0 then '-' else '' end||s||'.'||lpad((abs(p)%100)::text,2,'0'); end $$;
-- basis points as a percent without trailing zeros: 500 -> 5, 40 -> 0.4, 1250 -> 12.5
create or replace function _pct(bps bigint) returns text language sql immutable set search_path=public as $$
 select rtrim(rtrim(to_char(bps/100.0,'FM999999990.99'),'0'),'.') $$;

create or replace function _loan_agreement(l loans) returns text language plpgsql stable security definer set search_path=public as $$
declare m profiles; o profiles; n text:=E'\n';
begin
 select * into m from profiles where id=l.member_id; select * into o from profiles where role='owner' limit 1;
 return '## Parties'||n||'Lender: '||coalesce(o.full_name,'Lender')||' (UPI '||coalesce(o.upi_id,'')||')'||n||
  'Borrower: '||m.full_name||' ('||coalesce(m.email,'')||', mobile '||coalesce(m.mobile,'')||', UPI '||m.upi_id||')'||n||n||
  '## Loan terms'||n||'Principal (the amount you must repay): '||_rs(l.principal)||n||
  'Processing fee ('||_pct(round(l.disbursal_fee*10000.0/l.principal)::bigint)||'% of principal): '||_rs(l.disbursal_fee)||', deducted from the amount paid out'||n||
  'Amount you will receive: '||_rs(l.principal-l.disbursal_fee)||n||
  'Term: '||cfg('term_days')||' days from payout. The due date is set when the lender pays out.'||n||'Interest: none.'||n||n||
  '## Repayment'||n||'You may repay in parts or in full on or before the due date. There is no fee on repayment; the only fee is the processing fee above. Payment is made by UPI to the lender and counts only after the lender confirms it against the UTR.'||n||n||
  '## Late payment'||n||'If principal remains after the due date plus a grace period of '||cfg('grace_days')||' days, a late fee of '||_pct(cfg('late_fee_rate_bps_per_day'))||'% of the outstanding principal is charged per day for up to '||cfg('late_fee_max_days')||' days. Accrued late fees are payable together with each repayment. After that period the loan is marked defaulted and your account is suspended.'||n||n||
  '## Credit limit'||n||'Your limit is currently '||_rs(m.current_limit)||'. It may be increased after an on-time full repayment, up to the pool ceiling, and may be changed or withdrawn by the lender.'||n||n||
  '## Electronic acceptance'||n||'By clicking "I agree, e-sign" you confirm that you have read this whole agreement, that you understand it, and that you accept it. Your acceptance is recorded with your account, the date and time, and a fingerprint of this exact text. This is a template and not legal advice.'; end $$;

create or replace function _fund_agreement(m profiles, amt bigint, months int) returns text language plpgsql stable security definer set search_path=public as $$
declare o profiles; n text:=E'\n'; r text:=_pct(cfg('fund_rate_bps'));
begin
 select * into o from profiles where role='owner' limit 1;
 return '## Parties'||n||'Borrower (pool owner): '||coalesce(o.full_name,'Owner')||' (UPI '||coalesce(o.upi_id,'')||')'||n||
  'Investor: '||m.full_name||' ('||coalesce(m.email,'')||', mobile '||coalesce(m.mobile,'')||', UPI '||m.upi_id||')'||n||n||
  '## Fund terms'||n||'Amount invested: '||_rs(amt)||n||'Tenure: '||months||' months, starting on the day the owner confirms your payment.'||n||
  'Interest: '||r||'% a year, worked out every day on the amount still in the fund (amount x '||r||'% / 365 for each day).'||n||n||
  '## Interest payments'||n||'Interest earned in each calendar month is paid to your UPI ID after the month ends. Interest for the last part of the tenure is paid at maturity.'||n||n||
  '## Maturity'||n||'At the end of the tenure the full amount still in the fund is paid back to your UPI ID with no fee.'||n||n||
  '## Early withdrawal'||n||'You may withdraw any amount of at least '||_rs(cfg('fund_min'))||' before maturity. A fee of '||_pct(cfg('fund_early_fee_bps'))||'% of the amount you withdraw is deducted. What stays in the fund must be zero or at least '||_rs(cfg('fund_min'))||'. Interest continues on what stays.'||n||n||
  '## Use of money and risk'||n||'Your money joins the lending pool and is lent to other members of this private circle. If borrowers do not repay, payments to you may be delayed or reduced. This is not a bank deposit and is not covered by DICGC deposit insurance.'||n||n||
  '## Payments'||n||'You pay by UPI to the owner and enter the UTR. The fund starts only after the owner confirms the payment against the UTR. All payments to you are made by UPI and recorded in the app.'||n||n||
  '## Electronic acceptance'||n||'By clicking "I agree, e-sign" you confirm that you have read this whole agreement, that you understand it, and that you accept it. Your acceptance is recorded with your account, the date and time, and a fingerprint of this exact text. This is a template and not legal advice.'; end $$;

-- what the app shows in the reader (and what must be signed)
create or replace function loan_agreement(lid bigint) returns text language plpgsql stable security definer set search_path=public as $$
declare l loans;
begin select * into l from loans where id=lid and (member_id=auth.uid() or is_owner());
 if l.id is null then raise exception 'Loan not found'; end if;
 return coalesce(l.agreement_text,_loan_agreement(l)); end $$;
create or replace function fund_agreement(amt bigint, months int) returns text language plpgsql stable security definer set search_path=public as $$
declare m profiles;
begin select * into m from profiles where id=auth.uid();
 if m.id is null or m.role<>'member' then raise exception 'Members only'; end if;
 if amt is null or amt<=0 or months not in(3,6,9,12) then raise exception 'Choose an amount and 3, 6, 9 or 12 months'; end if;
 return _fund_agreement(m,amt,months); end $$;

create or replace function sign_loan(lid bigint, txt text, h text) returns void language plpgsql security definer set search_path=public as $$
declare l loans; nm text; srv text;
begin perform pg_advisory_xact_lock(1);
 select * into l from loans where id=lid and member_id=auth.uid() and status='awaiting_signature' for update;
 if l.id is null then raise exception 'Nothing to sign'; end if;
 srv:=_loan_agreement(l);
 if txt is distinct from srv then raise exception 'The agreement has changed. Please read it again.'; end if;
 if h is null or h<>encode(sha256(convert_to(srv,'UTF8')),'hex') then raise exception 'Agreement fingerprint does not match'; end if;
 select full_name into nm from profiles where id=auth.uid();
 update loans set status='awaiting_payout',signed_at=now(),signed_name=nm,agreement_text=srv,agreement_hash=h where id=lid;
 perform _notify(_owner_id(),'Pay out now','Send '||_inr(l.principal-l.disbursal_fee)||' to '||nm); end $$;

-- 3. UTR check: 12 digits, never reused (rejected ones do not count) -------------------------------------------
create or replace function _chk_utr(u text) returns text language plpgsql stable security definer set search_path=public as $$
declare v text:=regexp_replace(coalesce(u,''),'\s','','g');
begin
 if v !~ '^[0-9]{12}$' then raise exception 'Enter the 12-digit UTR from your UPI app'; end if;
 if exists(select 1 from repayments where utr=v and status<>'rejected')
  or exists(select 1 from funds where pay_utr=v and status<>'awaiting_payment' and not coalesce(pay_rejected,false)) then
  raise exception 'This UTR is already used for another payment. Check the UTR in your UPI app.'; end if;
 return v; end $$;

create or replace function submit_repayment(lid bigint,pa bigint,utr text) returns void language plpgsql security definer set search_path=public as $$
declare l loans; lt bigint; op bigint; u text;
begin perform pg_advisory_xact_lock(1);
 select * into l from loans where id=lid and member_id=auth.uid() and status in('active','overdue','defaulted') for update;
 if l.id is null then raise exception 'No repayable loan'; end if;
 op:=out_p(lid); lt:=late_due(lid);
 if pa is null or pa<0 or pa>op or (pa=0 and op>0) then raise exception 'Enter a principal between ₹0.01 and %',_inr(op); end if;
 if pa+lt<=0 then raise exception 'Nothing to pay'; end if;
 if exists(select 1 from repayments where loan_id=lid and status='pending') then raise exception 'A repayment is already awaiting confirmation'; end if;
 u:=_chk_utr(utr);
 insert into repayments(loan_id,member_id,principal_paid,fee,late_fee_paid,total_paid,utr) values(lid,auth.uid(),pa,0,lt,pa+lt,u);
 perform _notify(_owner_id(),'Confirm repayment',_inr(pa+lt)||' submitted, UTR '||u); end $$;

create or replace function submit_fund_payment(bid bigint, utr text) returns void language plpgsql security definer set search_path=public as $$
declare b funds; u text;
begin perform pg_advisory_xact_lock(1);
 if not exists(select 1 from funds where id=bid and member_id=auth.uid() and status='awaiting_payment') then raise exception 'Nothing to pay for'; end if;
 u:=_chk_utr(utr);
 update funds set status='awaiting_confirmation',pay_utr=u,pay_submitted_at=now(),pay_rejected=false
  where id=bid and member_id=auth.uid() and status='awaiting_payment' returning * into b;
 perform _notify(_owner_id(),'Confirm fund payment',(select full_name from profiles where id=b.member_id)||' paid '||_inr(b.principal)||' for fund #'||b.id||', UTR '||u); end $$;

create or replace function invest_fund(amt bigint, months int, txt text, h text) returns bigint language plpgsql security definer set search_path=public as $$
declare m profiles; bid bigint; srv text;
begin perform pg_advisory_xact_lock(1);
 if cfg('funds_enabled')<>1 then raise exception 'Emerger Fund is not open right now'; end if;
 select * into m from profiles where id=auth.uid();
 if m.id is null or m.role<>'member' then raise exception 'Members only'; end if;
 if m.status<>'active' then raise exception 'Your account is %',m.status; end if;
 if amt is null or amt<cfg('fund_min') then raise exception 'Minimum investment is %',_inr(cfg('fund_min')); end if;
 if months is null or months not in(3,6,9,12) then raise exception 'Choose 3, 6, 9 or 12 months'; end if;
 if exists(select 1 from funds where member_id=m.id and status in('awaiting_payment','awaiting_confirmation')) then raise exception 'Finish paying for your other fund first'; end if;
 srv:=_fund_agreement(m,amt,months);
 if txt is distinct from srv then raise exception 'The agreement has changed. Please read it again.'; end if;
 if h is null or h<>encode(sha256(convert_to(srv,'UTF8')),'hex') then raise exception 'Agreement fingerprint does not match'; end if;
 insert into funds(member_id,principal,tenure_months,rate_bps,early_fee_bps,status,signed_at,signed_name,agreement_text,agreement_hash)
  values(m.id,amt,months,cfg('fund_rate_bps'),cfg('fund_early_fee_bps'),'awaiting_payment',now(),m.full_name,srv,h) returning id into bid;
 return bid; end $$;

-- 4. Sign-up checks and the owner's UPI ID ----------------------------------------------------------------------
create or replace function _chk_profile(nm text, upi text) returns void language plpgsql immutable set search_path=public as $$
begin
 if nm is null or length(trim(nm))<1 or length(nm)>80 then raise exception 'Enter your name (up to 80 letters)'; end if;
 if upi is null or upi !~ '^[A-Za-z0-9._-]{1,200}@[A-Za-z][A-Za-z0-9.-]{1,63}$' then raise exception 'Enter a valid UPI ID, like name@bank'; end if; end $$;

create or replace function claim_owner(nm text,upi text,mob text) returns void language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from profiles where role='owner') then raise exception 'Owner already exists'; end if;
 if not is_owner_email() then raise exception 'This Google account is not the owner account'; end if;
 perform _chk_profile(nm,upi); perform _chk_mobile(mob);
 insert into profiles(id,full_name,email,upi_id,role,current_limit,mobile) values(auth.uid(),trim(nm),auth.jwt()->>'email',trim(upi),'owner',0,mob); end $$;

create or replace function join_app(ic text,nm text,upi text,mob text) returns void language plpgsql security definer set search_path=public as $$
declare v invites;
begin
 if exists(select 1 from profiles where id=auth.uid()) then raise exception 'Already joined'; end if;
 if is_owner_email() then raise exception 'Use the owner setup for this account'; end if;
 perform _chk_profile(nm,upi); perform _chk_mobile(mob);
 select * into v from invites where code=upper(trim(ic)) for update;
 if v.code is null or v.status<>'open' or v.expires_at<now() then raise exception 'Invalid or expired invite code'; end if;
 insert into profiles(id,full_name,email,upi_id,current_limit,mobile) values(auth.uid(),trim(nm),auth.jwt()->>'email',trim(upi),cfg('start_limit'),mob);
 update invites set status='used',used_by=auth.uid() where code=v.code;
 perform _notify(_owner_id(),'New member',trim(nm)||' joined'); end $$;

-- the owner's name and UPI ID: only for people who have joined
create or replace function owner_info() returns json language plpgsql stable security definer set search_path=public as $$
begin if not exists(select 1 from profiles where id=auth.uid()) then return null; end if;
 return (select json_build_object('name',full_name,'upi_id',upi_id) from profiles where role='owner' limit 1); end $$;

-- 5. Who may call what -----------------------------------------------------------------------------------------
revoke execute on function _rs(bigint), _pct(bigint), _loan_agreement(loans), _fund_agreement(profiles,bigint,int), _chk_utr(text), _chk_profile(text,text) from public, anon, authenticated;
revoke execute on function loan_agreement(bigint), fund_agreement(bigint,int), sign_loan(bigint,text,text), submit_repayment(bigint,bigint,text), submit_fund_payment(bigint,text),
 invest_fund(bigint,int,text,text), claim_owner(text,text,text), join_app(text,text,text,text), owner_info() from public, anon;
grant execute on function loan_agreement(bigint), fund_agreement(bigint,int), sign_loan(bigint,text,text), submit_repayment(bigint,bigint,text), submit_fund_payment(bigint,text),
 invest_fund(bigint,int,text,text), claim_owner(text,text,text), join_app(text,text,text,text), owner_info() to authenticated;
