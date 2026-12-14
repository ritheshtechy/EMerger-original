-- EMERGER v2: Emerger Bond becomes Emerger Fund, the member Pay ledger, and the member Dashboard.
-- Run once in Supabase > SQL Editor, after migration_bonds.sql. Existing data is kept:
-- tables, columns and settings are renamed in place; signed agreements keep their text and fingerprint.
-- Ledger lines are insert-only, so old lines keep their bond_* type names; new lines use fund_*.

-- 1. Rename bond -> fund (tables, columns, indexes, settings, stored notification text)
alter table bonds rename to funds;
alter table bond_accruals rename to fund_accruals;
alter table bond_payouts rename to fund_payouts;
alter table fund_accruals rename column bond_id to fund_id;
alter table fund_payouts rename column bond_id to fund_id;
alter index if exists bonds_member rename to funds_member;
alter index if exists bond_payouts_period rename to fund_payouts_period;
alter index if exists bond_payouts_member rename to fund_payouts_member;
update settings set key='funds_enabled' where key='bonds_enabled';
update settings set key='fund_rate_bps' where key='bond_rate_bps';
update settings set key='fund_early_fee_bps' where key='bond_early_fee_bps';
update settings set key='fund_min' where key='bond_min';
update notifications set title=replace(replace(title,'Bond','Fund'),'bond','fund'), body=replace(replace(body,'Bond','Fund'),'bond','fund')
 where title ilike '%bond%' or body ilike '%bond%';

-- old bond functions go; the fund versions below replace them (fund_summary becomes pool_summary)
drop function if exists invest_bond(bigint,int,text,text), submit_bond_payment(bigint,text), cancel_bond(bigint), withdraw_bond(bigint,bigint),
 confirm_bond_payment(bigint), reject_bond_payment(bigint), mark_bond_payout_paid(bigint,text),
 _bond_accrue(funds,date), _bond_interest_payout(funds,text,date), _bond_interest_open(bigint,date), _bonds_daily(), bonds_out(), bond_due_pool(), fund_summary();

-- 2. Money helpers (Emerger Fund)
create or replace function funds_out() returns bigint language sql stable security definer set search_path=public as $$
 select coalesce((select sum(balance) from funds where status='active'),0)::bigint $$;
-- withdrawals and maturity payouts not yet sent (they come out of the pool)
create or replace function fund_due_pool() returns bigint language sql stable security definer set search_path=public as $$
 select coalesce((select sum(gross) from fund_payouts where status='due' and kind in('withdrawal','maturity')),0)::bigint $$;

-- Cash the owner may lend: pool minus cash reserved for signed/approved loans and for fund money owed now
create or replace function free_pool() returns bigint language sql stable security definer set search_path=public as $$
 select pool_bal()-coalesce((select sum(principal) from loans where status in('awaiting_signature','awaiting_payout')),0)::bigint-fund_due_pool() $$;

create or replace function pool_summary() returns json language plpgsql stable security definer set search_path=public as $$
begin perform _need_owner();
 return json_build_object('pool',pool_bal(),'free',free_pool(),'revenue',rev_bal(),'ceiling',ceiling_limit(),
  'outstanding',coalesce((select sum(out_p(id)) from loans where status in('active','overdue','defaulted')),0),
  'fees',coalesce((select sum(amount) from ledger_entries where entry_type in('disbursal_fee','repayment_fee','fund_fee','bond_fee')),0),
  'late_fees',coalesce((select sum(amount) from ledger_entries where entry_type='late_fee'),0),
  'funds',funds_out(),'fund_due',coalesce((select sum(net) from fund_payouts where status='due'),0),
  'fund_interest_paid',-coalesce((select sum(amount) from ledger_entries where entry_type in('fund_interest','bond_interest')),0)); end $$;

-- The owner may withdraw only their own money: never fund holders' money, never cash that is reserved
create or replace function owner_cash(kind text,amt bigint) returns void language plpgsql security definer set search_path=public as $$
declare own bigint;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 if amt is null or amt<=0 then raise exception 'Enter an amount'; end if;
 if kind='topup' then insert into ledger_entries(account,entry_type,amount) values('pool','topup',amt);
 elsif kind='withdrawal' then
  own:=pool_bal()+coalesce((select sum(out_p(id)) from loans where status in('active','overdue','defaulted')),0)-funds_out()-fund_due_pool();
  if amt>free_pool() then raise exception 'Not enough free pool'; end if;
  if amt>own then raise exception 'Only % of the pool is your own money. The rest belongs to fund holders.',_inr(greatest(own,0)); end if;
  insert into ledger_entries(account,entry_type,amount) values('pool','withdrawal',-amt);
 elsif kind='revenue_to_pool' then if amt>rev_bal() then raise exception 'Not enough revenue'; end if;
  insert into ledger_entries(account,entry_type,amount) values('revenue','revenue_to_pool',-amt),('pool','revenue_to_pool',amt);
 else raise exception 'Unknown kind'; end if;
 perform _audit(kind,'ledger_entries','',jsonb_build_object('amount',amt)); perform run_queue(); end $$;

-- 3. Interest: accrue every finished day up to (not including) today and maturity; create month-end payouts
create or replace function _fund_accrue(b funds, upto date) returns void language plpgsql security definer set search_path=public as $$
declare d date:=greatest(coalesce(b.accrued_to+1,b.start_date),b.start_date); last date:=least(upto,b.maturity_date)-1;
begin
 if b.status<>'active' or b.start_date is null then return; end if;
 while d<=last loop
  if b.balance>0 then insert into fund_accruals(fund_id,d,balance,amount) values(b.id,d,b.balance,b.balance*b.rate_bps/10000.0/365) on conflict do nothing; end if;
  d:=d+1; end loop;
 if last>=coalesce(b.accrued_to,b.start_date-1) then update funds set accrued_to=last where id=b.id; end if; end $$;

-- interest earned so far (rounded to paise) minus interest payouts already created
create or replace function _fund_interest_open(bid bigint, upto date) returns bigint language sql stable security definer set search_path=public as $$
 select (round(coalesce((select sum(amount) from fund_accruals where fund_id=bid and d<=upto),0))
  -coalesce((select sum(gross) from fund_payouts where fund_id=bid and kind='interest'),0))::bigint $$;

create or replace function _fund_interest_payout(b funds, per text, upto date) returns void language plpgsql security definer set search_path=public as $$
declare a bigint:=_fund_interest_open(b.id,upto);
begin
 if a>0 then
  insert into fund_payouts(fund_id,member_id,kind,period,gross,net) values(b.id,b.member_id,'interest',per,a,a) on conflict do nothing;
  if found then perform _notify(b.member_id,'Fund interest',_inr(a)||' interest on fund #'||b.id||' is on its way.');
   perform _notify(_owner_id(),'Pay fund interest','Send '||_inr(a)||' interest to '||(select full_name from profiles where id=b.member_id)||'.'); end if;
 end if; end $$;

-- 4. Member actions
create or replace function invest_fund(amt bigint, months int, txt text, h text) returns bigint language plpgsql security definer set search_path=public as $$
declare m profiles; bid bigint;
begin perform pg_advisory_xact_lock(1);
 if cfg('funds_enabled')<>1 then raise exception 'Emerger Fund is not open right now'; end if;
 select * into m from profiles where id=auth.uid();
 if m.id is null or m.role<>'member' then raise exception 'Members only'; end if;
 if m.status<>'active' then raise exception 'Your account is %',m.status; end if;
 if amt is null or amt<cfg('fund_min') then raise exception 'Minimum investment is %',_inr(cfg('fund_min')); end if;
 if months is null or months not in(3,6,9,12) then raise exception 'Choose 3, 6, 9 or 12 months'; end if;
 if exists(select 1 from funds where member_id=m.id and status in('awaiting_payment','awaiting_confirmation')) then raise exception 'Finish paying for your other fund first'; end if;
 if txt is null or length(txt)<300 or length(txt)>20000 then raise exception 'Agreement text is missing'; end if;
 if h is null or h<>encode(sha256(convert_to(txt,'UTF8')),'hex') then raise exception 'Agreement fingerprint does not match'; end if;
 insert into funds(member_id,principal,tenure_months,rate_bps,early_fee_bps,status,signed_at,signed_name,agreement_text,agreement_hash)
  values(m.id,amt,months,cfg('fund_rate_bps'),cfg('fund_early_fee_bps'),'awaiting_payment',now(),m.full_name,txt,h) returning id into bid;
 return bid; end $$;

create or replace function submit_fund_payment(bid bigint, utr text) returns void language plpgsql security definer set search_path=public as $$
declare b funds;
begin perform pg_advisory_xact_lock(1);
 update funds set status='awaiting_confirmation',pay_utr=utr,pay_submitted_at=now(),pay_rejected=false
  where id=bid and member_id=auth.uid() and status='awaiting_payment' returning * into b;
 if b.id is null then raise exception 'Nothing to pay for'; end if;
 perform _notify(_owner_id(),'Confirm fund payment',(select full_name from profiles where id=b.member_id)||' paid '||_inr(b.principal)||' for fund #'||b.id||', UTR '||coalesce(utr,'NA')); end $$;

create or replace function cancel_fund(bid bigint) returns void language plpgsql security definer set search_path=public as $$
begin perform pg_advisory_xact_lock(1);
 update funds set status='cancelled',closed_at=now() where id=bid and member_id=auth.uid() and status in('awaiting_payment','awaiting_confirmation');
 if not found then raise exception 'Cannot cancel'; end if; end $$;

create or replace function withdraw_fund(bid bigint, amt bigint) returns void language plpgsql security definer set search_path=public as $$
declare b funds; f bigint; mn bigint:=cfg('fund_min');
begin perform pg_advisory_xact_lock(1);
 select * into b from funds where id=bid and member_id=auth.uid() and status='active' for update;
 if b.id is null then raise exception 'No active fund'; end if;
 if amt is null or amt<mn or amt>b.balance then raise exception 'Withdraw between % and %',_inr(mn),_inr(b.balance); end if;
 if b.balance-amt>0 and b.balance-amt<mn then raise exception 'Leave at least % in the fund, or withdraw all of it',_inr(mn); end if;
 perform _fund_accrue(b,_today()); select * into b from funds where id=bid;
 f:=round(amt*b.early_fee_bps/10000.0)::bigint;
 insert into fund_payouts(fund_id,member_id,kind,gross,fee,net) values(b.id,b.member_id,'withdrawal',amt,f,amt-f);
 update funds set balance=balance-amt where id=b.id;
 if b.balance-amt=0 then
  perform _fund_interest_payout(b,'final',_today());
  update funds set status='closed',closed_reason='withdrawn',closed_at=now() where id=b.id; end if;
 perform _notify(_owner_id(),'Send fund withdrawal','Send '||_inr(amt-f)||' to '||(select full_name from profiles where id=b.member_id)||' (fund #'||b.id||').'); end $$;

-- 5. Owner actions
create or replace function confirm_fund_payment(bid bigint) returns void language plpgsql security definer set search_path=public as $$
declare b funds; t date:=_today();
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 update funds set status='active',balance=principal,start_date=t,maturity_date=(t+(tenure_months||' months')::interval)::date,accrued_to=t-1,confirmed_at=now()
  where id=bid and status='awaiting_confirmation' returning * into b;
 if b.id is null then raise exception 'Not awaiting confirmation'; end if;
 insert into ledger_entries(account,entry_type,amount,member_id,note) values('pool','fund_in',b.principal,b.member_id,'fund #'||b.id||' UTR '||coalesce(b.pay_utr,''));
 perform _audit('confirm_fund_payment','funds',bid::text,jsonb_build_object('amount',b.principal,'utr',b.pay_utr));
 perform _notify(b.member_id,'Fund started','Your fund #'||b.id||' of '||_inr(b.principal)||' started today. It matures on '||to_char(b.maturity_date,'DD Mon YYYY')||'.');
 perform run_queue(); end $$;

create or replace function reject_fund_payment(bid bigint) returns void language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 update funds set status='awaiting_payment',pay_rejected=true where id=bid and status='awaiting_confirmation' returning member_id into mid;
 if mid is null then raise exception 'Not awaiting confirmation'; end if;
 perform _audit('reject_fund_payment','funds',bid::text);
 perform _notify(mid,'Fund payment not found','We could not match the UTR for fund #'||bid||'. Please check it and send it again.'); end $$;

create or replace function mark_fund_payout_paid(pid bigint, utr text) returns void language plpgsql security definer set search_path=public as $$
declare p fund_payouts; fromrev bigint;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 select * into p from fund_payouts where id=pid and status='due' for update;
 if p.id is null then raise exception 'Not due'; end if;
 if p.kind='interest' then
  fromrev:=least(p.net,greatest(rev_bal(),0));
  if p.net-fromrev>free_pool() then raise exception 'Not enough free cash. Top up the pool first.'; end if;
  if fromrev>0 then insert into ledger_entries(account,entry_type,amount,member_id,note) values('revenue','fund_interest',-fromrev,p.member_id,'fund #'||p.fund_id||' '||coalesce(utr,'')); end if;
  if p.net-fromrev>0 then insert into ledger_entries(account,entry_type,amount,member_id,note) values('pool','fund_interest',-(p.net-fromrev),p.member_id,'fund #'||p.fund_id||' '||coalesce(utr,'')); end if;
 else
  -- this payout is already set aside in free_pool(); check the pool really has the cash
  if p.gross>pool_bal()-coalesce((select sum(principal) from loans where status in('awaiting_signature','awaiting_payout')),0) then raise exception 'Not enough cash in the pool. Wait for repayments or top up.'; end if;
  -- the whole amount leaves the fund; the member receives gross - fee and the fee is kept as revenue
  insert into ledger_entries(account,entry_type,amount,member_id,note) values('pool','fund_out',-p.gross,p.member_id,'fund #'||p.fund_id||' '||coalesce(utr,''));
  if p.fee>0 then insert into ledger_entries(account,entry_type,amount,member_id,note) values('revenue','fund_fee',p.fee,p.member_id,'fund #'||p.fund_id); end if;
 end if;
 update fund_payouts set status='paid',utr=mark_fund_payout_paid.utr,paid_at=now() where id=p.id;
 perform _audit('mark_fund_payout_paid','fund_payouts',pid::text,jsonb_build_object('kind',p.kind,'amount',p.net,'utr',utr));
 perform _notify(p.member_id,'Fund money sent',_inr(p.net)||' was sent to your UPI ('||p.kind||', fund #'||p.fund_id||').'); end $$;

-- 6. Daily job: everything from before, plus funds (expiry of unpaid funds, daily interest, month-end payouts, maturity)
create or replace function _funds_daily() returns void language plpgsql security definer set search_path=public as $$
declare b funds; t date:=_today(); per text;
begin
 for b in select * from funds where status in('awaiting_payment') and created_at<=now()-(cfg('queue_expiry_days')||' days')::interval loop
  update funds set status='expired',closed_at=now() where id=b.id;
  perform _notify(b.member_id,'Fund expired','Fund #'||b.id||' was not paid in time, so it was cancelled.'); end loop;
 for b in select * from funds where status='active' order by id loop
  perform _fund_accrue(b,t); select * into b from funds where id=b.id;
  -- one interest payout for every month that has fully ended
  for per in select distinct to_char(d,'YYYY-MM') from fund_accruals where fund_id=b.id and d<date_trunc('month',t)::date order by 1 loop
   if not exists(select 1 from fund_payouts where fund_id=b.id and kind='interest' and period=per) then
    perform _fund_interest_payout(b,per,(to_date(per,'YYYY-MM')+interval '1 month')::date-1); end if; end loop;
  if b.maturity_date<=t then
   perform _fund_interest_payout(b,'final',b.maturity_date);
   if b.balance>0 then insert into fund_payouts(fund_id,member_id,kind,gross,net) values(b.id,b.member_id,'maturity',b.balance,b.balance);
    perform _notify(_owner_id(),'Fund matured','Send '||_inr(b.balance)||' to '||(select full_name from profiles where id=b.member_id)||' (fund #'||b.id||' matured).'); end if;
   update funds set balance=0,status='closed',closed_reason='matured',closed_at=now() where id=b.id;
   perform _notify(b.member_id,'Fund matured','Fund #'||b.id||' matured. '||_inr(b.balance)||' is on its way to you.');
  end if;
 end loop; end $$;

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
 perform _funds_daily();
 perform run_queue(); end $$;

-- 7. Rules: fund settings join the owner's Rules screen
create or replace function update_setting(k text, v bigint) returns void language plpgsql security definer set search_path=public as $$
declare o bigint;
begin perform _need_owner();
 select value into o from settings where key=k for update;
 if o is null then raise exception 'Unknown setting %',k; end if;
 if v is null or v<0 then raise exception 'Enter a number of 0 or more'; end if;
 if k='fee_rate_bps' and v>2000 then raise exception 'Processing fee cannot be more than 20%%'; end if;
 if k='late_fee_rate_bps_per_day' and v>200 then raise exception 'Late fee cannot be more than 2%% a day'; end if;
 if k='auto_approve_pct' and v>100 then raise exception 'Instant approval cannot be more than 100%%'; end if;
 if k in('term_days','queue_expiry_days','late_fee_max_days') and (v<1 or v>365) then raise exception 'Enter between 1 and 365 days'; end if;
 if k='grace_days' and v>90 then raise exception 'Grace period cannot be more than 90 days'; end if;
 if k in('min_loan','start_limit','fund_min') and v<100 then raise exception 'Enter at least ₹1'; end if;
 if k='fund_rate_bps' and v>3600 then raise exception 'Fund interest cannot be more than 36%% a year'; end if;
 if k='fund_early_fee_bps' and v>1000 then raise exception 'Early withdrawal fee cannot be more than 10%%'; end if;
 if k='funds_enabled' and v not in(0,1) then raise exception 'Enter 1 to turn funds on or 0 to turn them off'; end if;
 update settings set value=v where key=k;
 perform _audit('update_setting','settings',k,jsonb_build_object('key',k,'old',o,'new',v)); end $$;

-- 8. Who may call what
revoke execute on function funds_out(), fund_due_pool(), _fund_accrue(funds,date), _fund_interest_open(bigint,date), _fund_interest_payout(funds,text,date), _funds_daily() from public, anon, authenticated;
revoke execute on function invest_fund(bigint,int,text,text), submit_fund_payment(bigint,text), cancel_fund(bigint), withdraw_fund(bigint,bigint),
 confirm_fund_payment(bigint), reject_fund_payment(bigint), mark_fund_payout_paid(bigint,text), free_pool(), pool_summary(), owner_cash(text,bigint), daily_job(), update_setting(text,bigint) from public, anon;
grant execute on function invest_fund(bigint,int,text,text), submit_fund_payment(bigint,text), cancel_fund(bigint), withdraw_fund(bigint,bigint),
 confirm_fund_payment(bigint), reject_fund_payment(bigint), mark_fund_payout_paid(bigint,text), free_pool(), pool_summary(), owner_cash(text,bigint), daily_job(), update_setting(text,bigint) to authenticated;

-- 9. Pay: the member's private UPI spending ledger
-- EMerger never moves this money: the member pays in their own UPI app and tells EMerger the result.
-- A row is saved as a "pending attempt" before the UPI app opens, so nothing is lost if the phone closes the app.
-- Only the member can see their rows: not the owner, not other members. Pay never touches the pool ledger.
create table if not exists pay_transactions(
 id bigint generated always as identity primary key,
 attempt_id uuid not null unique,                            -- made by the phone, so a repeated save cannot double-record
 member_id uuid not null references profiles(id) on delete cascade,
 method text not null check(method in('qr','upi_id','mobile')),
 payee_name text check(length(payee_name)<=100),
 payee_upi text check(payee_upi is null or payee_upi ~ '^[A-Za-z0-9._-]{2,200}@[A-Za-z][A-Za-z0-9.-]{1,63}$'),
 payee_mobile text check(payee_mobile is null or payee_mobile ~ '^[6-9][0-9]{9}$'),
 amount bigint not null check(amount>0 and amount<=10000000000),   -- paise, up to Rs 10 crore
 note text check(length(note)<=200),
 category text not null default 'Uncategorised' check(length(category) between 1 and 40),
 status text not null default 'pending' check(status in('pending','paid','failed','cancelled')),
 upi_ref text check(length(upi_ref)<=64),
 upi_app text check(length(upi_app)<=40),
 qr_ref text check(length(qr_ref)<=64), qr_mc text check(length(qr_mc)<=8),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
 check(payee_upi is not null or payee_mobile is not null));
create index if not exists pay_member on pay_transactions(member_id, created_at desc);
alter table pay_transactions enable row level security;
drop policy if exists pt_sel on pay_transactions;
create policy pt_sel on pay_transactions for select to authenticated using(member_id=auth.uid());
grant select on pay_transactions to authenticated;
do $$ begin
  alter publication supabase_realtime add table pay_transactions;
exception when others then null; end $$;

create or replace function _pay_me() returns uuid language plpgsql stable security definer set search_path=public as $$
begin if not exists(select 1 from profiles where id=auth.uid()) then raise exception 'Join first'; end if; return auth.uid(); end $$;

-- saved before the UPI app opens (or later, when the phone comes back online); safe to call twice
create or replace function pay_start_attempt(aid uuid, meth text, pname text, pupi text, pmob text, amt bigint, note text, app text, tref text, mc text, at timestamptz)
returns void language plpgsql security definer set search_path=public as $$
declare me uuid:=_pay_me(); who uuid;
begin
 if aid is null then raise exception 'Missing attempt id'; end if;
 select member_id into who from pay_transactions where attempt_id=aid;
 if who is not null then if who<>me then raise exception 'Not allowed'; end if; return; end if;
 if meth is null or meth not in('qr','upi_id','mobile') then raise exception 'Choose how to pay'; end if;
 if amt is null or amt<=0 then raise exception 'Enter an amount'; end if;
 if amt>10000000000 then raise exception 'Amount is too large'; end if;
 if meth='mobile' and (pmob is null or pmob !~ '^[6-9][0-9]{9}$') then raise exception 'Enter a valid 10 digit mobile number'; end if;
 if meth<>'mobile' and (pupi is null or pupi !~ '^[A-Za-z0-9._-]{2,200}@[A-Za-z][A-Za-z0-9.-]{1,63}$') then raise exception 'Enter a valid UPI ID, like name@bank'; end if;
 insert into pay_transactions(attempt_id,member_id,method,payee_name,payee_upi,payee_mobile,amount,note,upi_app,qr_ref,qr_mc,created_at)
  values(aid,me,meth,nullif(left(trim(pname),100),''),case when meth='mobile' then null else trim(pupi) end,case when meth='mobile' then pmob end,amt,
   nullif(left(trim(note),200),''),nullif(left(app,40),''),nullif(left(tref,64),''),nullif(left(mc,8),''),
   least(now(),greatest(coalesce(at,now()),now()-interval '30 days'))); end $$;

-- the member says how the payment went (EMerger cannot check with the bank: this is self-confirmed)
create or replace function pay_record_result(aid uuid, st text, ref text) returns void language plpgsql security definer set search_path=public as $$
begin
 if st is null or st not in('paid','failed','pending','cancelled') then raise exception 'Choose Paid, Failed or Not sure'; end if;
 update pay_transactions set status=st, upi_ref=coalesce(nullif(left(trim(ref),64),''),upi_ref), updated_at=now()
  where attempt_id=aid and member_id=_pay_me() and deleted_at is null;
 if not found then raise exception 'Payment not found'; end if; end $$;

create or replace function pay_set_category(aid uuid, cat text, note text) returns void language plpgsql security definer set search_path=public as $$
declare c text:=nullif(left(trim(cat),40),'');
begin
 update pay_transactions set category=coalesce(c,'Uncategorised'), note=nullif(left(trim(pay_set_category.note),200),''), updated_at=now()
  where attempt_id=aid and member_id=_pay_me() and deleted_at is null;
 if not found then raise exception 'Payment not found'; end if; end $$;

-- a mistaken record is hidden, not erased: deleted_at keeps the trail
create or replace function pay_delete(aid uuid) returns void language plpgsql security definer set search_path=public as $$
begin
 update pay_transactions set deleted_at=now(), updated_at=now() where attempt_id=aid and member_id=_pay_me() and deleted_at is null;
 if not found then raise exception 'Payment not found'; end if; end $$;

-- 10. Member Dashboard: one read-only call with the signed-in member's whole position
create or replace function member_dashboard() returns json language plpgsql stable security definer set search_path=public as $$
declare m profiles; l loans; t date:=_today(); ms date:=date_trunc('month',_today())::date;
begin
 select * into m from profiles where id=auth.uid();
 if m.id is null then raise exception 'Join first'; end if;
 select * into l from loans where member_id=m.id and status in('pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted') order by id desc limit 1;
 return json_build_object(
  'limit',m.current_limit,'next_limit',m.current_limit+cfg('limit_step'),'status',m.status,
  'loan',case when l.id is null then null else json_build_object('id',l.id,'status',l.status,'principal',l.principal,'due_date',l.due_date,
    'owed',case when l.status in('active','overdue','defaulted') then out_p(l.id)+late_due(l.id) else 0 end,
    'late_due',case when l.status in('active','overdue','defaulted') then late_due(l.id) else 0 end) end,
  'loans_taken',(select count(*) from loans where member_id=m.id and disbursed_at is not null),
  'loans_closed',(select count(*) from loans where member_id=m.id and status='closed'),
  'closed_on_time',(select count(*) from loans where member_id=m.id and status='closed' and closed_on_time),
  'fund',json_build_object('enabled',cfg('funds_enabled')=1,
    'invested',(select coalesce(sum(balance),0) from funds where member_id=m.id and status='active'),
    'active',(select count(*) from funds where member_id=m.id and status='active'),
    'interest_earned',(select coalesce(round(sum(a.amount)),0) from fund_accruals a join funds f on f.id=a.fund_id where f.member_id=m.id),
    'interest_month',(select coalesce(round(sum(a.amount)),0) from fund_accruals a join funds f on f.id=a.fund_id where f.member_id=m.id and a.d>=ms),
    'interest_paid',(select coalesce(sum(net),0) from fund_payouts where member_id=m.id and kind='interest' and status='paid'),
    'next_payout',(date_trunc('month',t)+interval '1 month')::date,
    'next_maturity',(select min(maturity_date) from funds where member_id=m.id and status='active')),
  'pay',json_build_object(
    'month_spent',(select coalesce(sum(amount),0) from pay_transactions where member_id=m.id and status='paid' and deleted_at is null and (created_at at time zone 'Asia/Kolkata')::date>=ms),
    'top_category',(select category from pay_transactions where member_id=m.id and status='paid' and deleted_at is null and (created_at at time zone 'Asia/Kolkata')::date>=ms group by category order by sum(amount) desc, category limit 1),
    'pending',(select count(*) from pay_transactions where member_id=m.id and status='pending' and deleted_at is null),
    'last',(select coalesce(json_agg(x),'[]'::json) from (select payee_name,payee_upi,payee_mobile,amount,category,created_at from pay_transactions
             where member_id=m.id and status='paid' and deleted_at is null order by created_at desc limit 3) x)),
  'limit_history',(select coalesce(json_agg(json_build_object('old',old_limit,'new',new_limit,'reason',reason,'at',created_at) order by id),'[]'::json) from limit_history where member_id=m.id)); end $$;

-- 11. Who may call what (new functions)
revoke execute on function _pay_me() from public, anon, authenticated;
revoke execute on function pay_start_attempt(uuid,text,text,text,text,bigint,text,text,text,text,timestamptz), pay_record_result(uuid,text,text),
 pay_set_category(uuid,text,text), pay_delete(uuid), member_dashboard() from public, anon;
grant execute on function pay_start_attempt(uuid,text,text,text,text,bigint,text,text,text,text,timestamptz), pay_record_result(uuid,text,text),
 pay_set_category(uuid,text,text), pay_delete(uuid), member_dashboard() to authenticated;
