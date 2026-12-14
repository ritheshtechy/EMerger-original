-- EMERGER BOND: members invest in the pool and earn interest.
-- Run once in Supabase > SQL Editor, after all earlier migrations (including migration_settings.sql).
--
-- How it works
--  * A member picks an amount (min Rs 100) and a tenure (3, 6, 9 or 12 months), reads and e-signs the
--    bond agreement, pays the owner by UPI and enters the UTR. The owner confirms; the bond starts that day.
--  * Interest: 12% a year (setting bond_rate_bps), worked out every day on the current balance
--    (balance x rate / 365) and paid at the end of every month. The owner sends it by UPI and enters the UTR.
--  * Early withdrawal: any amount (min Rs 100) before maturity; a 1% fee (bond_early_fee_bps) is charged
--    on the amount withdrawn. Whatever stays in the bond must be 0 or at least Rs 100.
--  * Maturity: the balance and the last interest are paid out, with no fee.
--  * Bonds are OFF until the owner turns them on (bonds_enabled = 1 in More > Rules).
--  * Bond money joins the lending pool. The owner cannot withdraw bond holders' money for themselves.

-- 1. Settings
insert into settings values ('bond_rate_bps',1200),('bond_early_fee_bps',100),('bond_min',10000),('bonds_enabled',0)
on conflict (key) do nothing;

-- 2. Tables
create table if not exists bonds(
 id bigint generated always as identity primary key,
 member_id uuid not null references profiles(id),
 principal bigint not null check(principal>0),              -- amount invested
 balance bigint not null default 0 check(balance>=0),        -- amount still in the bond
 tenure_months int not null check(tenure_months in(3,6,9,12)),
 rate_bps int not null check(rate_bps>=0),                   -- interest rate fixed at signing
 early_fee_bps int not null check(early_fee_bps>=0),         -- early withdrawal fee fixed at signing
 status text not null check(status in('awaiting_payment','awaiting_confirmation','active','closed','cancelled','expired')),
 closed_reason text check(closed_reason in('matured','withdrawn')),
 signed_at timestamptz, signed_name text, agreement_text text, agreement_hash text,
 pay_utr text, pay_submitted_at timestamptz, pay_rejected boolean not null default false,
 start_date date, maturity_date date, accrued_to date,
 confirmed_at timestamptz, closed_at timestamptz, created_at timestamptz not null default now());
create index if not exists bonds_member on bonds(member_id);

-- one row per bond per day: the interest earned that day (fractions of a paisa are kept; payouts round)
create table if not exists bond_accruals(
 bond_id bigint not null references bonds(id), d date not null, balance bigint not null, amount numeric(20,6) not null,
 primary key(bond_id,d));

-- money the owner must send to a member: monthly interest, withdrawals and maturity
create table if not exists bond_payouts(
 id bigint generated always as identity primary key,
 bond_id bigint not null references bonds(id), member_id uuid not null references profiles(id),
 kind text not null check(kind in('interest','withdrawal','maturity')),
 period text,                                                -- 'YYYY-MM' for monthly interest, 'final' for the last one
 gross bigint not null check(gross>0), fee bigint not null default 0 check(fee>=0), net bigint not null check(net>0),
 status text not null default 'due' check(status in('due','paid')),
 utr text, paid_at timestamptz, created_at timestamptz not null default now());
create unique index if not exists bond_payouts_period on bond_payouts(bond_id,period) where kind='interest';
create index if not exists bond_payouts_member on bond_payouts(member_id);

-- 3. Read rules: members see only their own bonds; the owner sees everything. All writes go through functions.
alter table bonds enable row level security; alter table bond_accruals enable row level security; alter table bond_payouts enable row level security;
drop policy if exists b_sel on bonds; drop policy if exists ba_sel on bond_accruals; drop policy if exists bp_sel on bond_payouts;
create policy b_sel on bonds for select to authenticated using(member_id=auth.uid() or is_owner());
create policy ba_sel on bond_accruals for select to authenticated using(is_owner() or exists(select 1 from bonds b where b.id=bond_id and b.member_id=auth.uid()));
create policy bp_sel on bond_payouts for select to authenticated using(member_id=auth.uid() or is_owner());
grant select on bonds, bond_accruals, bond_payouts to authenticated;
do $$ begin
  alter publication supabase_realtime add table bonds, bond_payouts;
exception when others then null; end $$;

-- 4. Money helpers
create or replace function bonds_out() returns bigint language sql stable security definer set search_path=public as $$
 select coalesce((select sum(balance) from bonds where status='active'),0)::bigint $$;
-- withdrawals and maturity payouts not yet sent (they come out of the pool)
create or replace function bond_due_pool() returns bigint language sql stable security definer set search_path=public as $$
 select coalesce((select sum(gross) from bond_payouts where status='due' and kind in('withdrawal','maturity')),0)::bigint $$;

-- Cash the owner may lend: pool minus cash reserved for signed/approved loans and for bond money owed now
create or replace function free_pool() returns bigint language sql stable security definer set search_path=public as $$
 select pool_bal()-coalesce((select sum(principal) from loans where status in('awaiting_signature','awaiting_payout')),0)::bigint-bond_due_pool() $$;

create or replace function fund_summary() returns json language plpgsql stable security definer set search_path=public as $$
begin perform _need_owner();
 return json_build_object('pool',pool_bal(),'free',free_pool(),'revenue',rev_bal(),'ceiling',ceiling_limit(),
  'outstanding',coalesce((select sum(out_p(id)) from loans where status in('active','overdue','defaulted')),0),
  'fees',coalesce((select sum(amount) from ledger_entries where entry_type in('disbursal_fee','repayment_fee','bond_fee')),0),
  'late_fees',coalesce((select sum(amount) from ledger_entries where entry_type='late_fee'),0),
  'bonds',bonds_out(),'bond_due',coalesce((select sum(net) from bond_payouts where status='due'),0),
  'bond_interest_paid',-coalesce((select sum(amount) from ledger_entries where entry_type='bond_interest'),0)); end $$;

-- The owner may withdraw only their own money: never bond holders' money, never cash that is reserved
create or replace function owner_cash(kind text,amt bigint) returns void language plpgsql security definer set search_path=public as $$
declare own bigint;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 if amt is null or amt<=0 then raise exception 'Enter an amount'; end if;
 if kind='topup' then insert into ledger_entries(account,entry_type,amount) values('pool','topup',amt);
 elsif kind='withdrawal' then
  own:=pool_bal()+coalesce((select sum(out_p(id)) from loans where status in('active','overdue','defaulted')),0)-bonds_out()-bond_due_pool();
  if amt>free_pool() then raise exception 'Not enough free pool'; end if;
  if amt>own then raise exception 'Only % of the pool is your own money. The rest belongs to bond holders.',_inr(greatest(own,0)); end if;
  insert into ledger_entries(account,entry_type,amount) values('pool','withdrawal',-amt);
 elsif kind='revenue_to_pool' then if amt>rev_bal() then raise exception 'Not enough revenue'; end if;
  insert into ledger_entries(account,entry_type,amount) values('revenue','revenue_to_pool',-amt),('pool','revenue_to_pool',amt);
 else raise exception 'Unknown kind'; end if;
 perform _audit(kind,'ledger_entries','',jsonb_build_object('amount',amt)); perform run_queue(); end $$;

-- 5. Interest: accrue every finished day up to (not including) today and maturity; create month-end payouts
create or replace function _bond_accrue(b bonds, upto date) returns void language plpgsql security definer set search_path=public as $$
declare d date:=greatest(coalesce(b.accrued_to+1,b.start_date),b.start_date); last date:=least(upto,b.maturity_date)-1;
begin
 if b.status<>'active' or b.start_date is null then return; end if;
 while d<=last loop
  if b.balance>0 then insert into bond_accruals(bond_id,d,balance,amount) values(b.id,d,b.balance,b.balance*b.rate_bps/10000.0/365) on conflict do nothing; end if;
  d:=d+1; end loop;
 if last>=coalesce(b.accrued_to,b.start_date-1) then update bonds set accrued_to=last where id=b.id; end if; end $$;

-- interest earned so far (rounded to paise) minus interest payouts already created
create or replace function _bond_interest_open(bid bigint, upto date) returns bigint language sql stable security definer set search_path=public as $$
 select (round(coalesce((select sum(amount) from bond_accruals where bond_id=bid and d<=upto),0))
  -coalesce((select sum(gross) from bond_payouts where bond_id=bid and kind='interest'),0))::bigint $$;

create or replace function _bond_interest_payout(b bonds, per text, upto date) returns void language plpgsql security definer set search_path=public as $$
declare a bigint:=_bond_interest_open(b.id,upto);
begin
 if a>0 then
  insert into bond_payouts(bond_id,member_id,kind,period,gross,net) values(b.id,b.member_id,'interest',per,a,a) on conflict do nothing;
  if found then perform _notify(b.member_id,'Bond interest',_inr(a)||' interest on bond #'||b.id||' is on its way.');
   perform _notify(_owner_id(),'Pay bond interest','Send '||_inr(a)||' interest to '||(select full_name from profiles where id=b.member_id)||'.'); end if;
 end if; end $$;

-- 6. Member actions
create or replace function invest_bond(amt bigint, months int, txt text, h text) returns bigint language plpgsql security definer set search_path=public as $$
declare m profiles; bid bigint;
begin perform pg_advisory_xact_lock(1);
 if cfg('bonds_enabled')<>1 then raise exception 'Emerger Bond is not open right now'; end if;
 select * into m from profiles where id=auth.uid();
 if m.id is null or m.role<>'member' then raise exception 'Members only'; end if;
 if m.status<>'active' then raise exception 'Your account is %',m.status; end if;
 if amt is null or amt<cfg('bond_min') then raise exception 'Minimum investment is %',_inr(cfg('bond_min')); end if;
 if months is null or months not in(3,6,9,12) then raise exception 'Choose 3, 6, 9 or 12 months'; end if;
 if exists(select 1 from bonds where member_id=m.id and status in('awaiting_payment','awaiting_confirmation')) then raise exception 'Finish paying for your other bond first'; end if;
 if txt is null or length(txt)<300 or length(txt)>20000 then raise exception 'Agreement text is missing'; end if;
 if h is null or h<>encode(sha256(convert_to(txt,'UTF8')),'hex') then raise exception 'Agreement fingerprint does not match'; end if;
 insert into bonds(member_id,principal,tenure_months,rate_bps,early_fee_bps,status,signed_at,signed_name,agreement_text,agreement_hash)
  values(m.id,amt,months,cfg('bond_rate_bps'),cfg('bond_early_fee_bps'),'awaiting_payment',now(),m.full_name,txt,h) returning id into bid;
 return bid; end $$;

create or replace function submit_bond_payment(bid bigint, utr text) returns void language plpgsql security definer set search_path=public as $$
declare b bonds;
begin perform pg_advisory_xact_lock(1);
 update bonds set status='awaiting_confirmation',pay_utr=utr,pay_submitted_at=now(),pay_rejected=false
  where id=bid and member_id=auth.uid() and status='awaiting_payment' returning * into b;
 if b.id is null then raise exception 'Nothing to pay for'; end if;
 perform _notify(_owner_id(),'Confirm bond payment',(select full_name from profiles where id=b.member_id)||' paid '||_inr(b.principal)||' for bond #'||b.id||', UTR '||coalesce(utr,'NA')); end $$;

create or replace function cancel_bond(bid bigint) returns void language plpgsql security definer set search_path=public as $$
begin perform pg_advisory_xact_lock(1);
 update bonds set status='cancelled',closed_at=now() where id=bid and member_id=auth.uid() and status in('awaiting_payment','awaiting_confirmation');
 if not found then raise exception 'Cannot cancel'; end if; end $$;

create or replace function withdraw_bond(bid bigint, amt bigint) returns void language plpgsql security definer set search_path=public as $$
declare b bonds; f bigint; mn bigint:=cfg('bond_min');
begin perform pg_advisory_xact_lock(1);
 select * into b from bonds where id=bid and member_id=auth.uid() and status='active' for update;
 if b.id is null then raise exception 'No active bond'; end if;
 if amt is null or amt<mn or amt>b.balance then raise exception 'Withdraw between % and %',_inr(mn),_inr(b.balance); end if;
 if b.balance-amt>0 and b.balance-amt<mn then raise exception 'Leave at least % in the bond, or withdraw all of it',_inr(mn); end if;
 perform _bond_accrue(b,_today()); select * into b from bonds where id=bid;
 f:=round(amt*b.early_fee_bps/10000.0)::bigint;
 insert into bond_payouts(bond_id,member_id,kind,gross,fee,net) values(b.id,b.member_id,'withdrawal',amt,f,amt-f);
 update bonds set balance=balance-amt where id=b.id;
 if b.balance-amt=0 then
  perform _bond_interest_payout(b,'final',_today());
  update bonds set status='closed',closed_reason='withdrawn',closed_at=now() where id=b.id; end if;
 perform _notify(_owner_id(),'Send bond withdrawal','Send '||_inr(amt-f)||' to '||(select full_name from profiles where id=b.member_id)||' (bond #'||b.id||').'); end $$;

-- 7. Owner actions
create or replace function confirm_bond_payment(bid bigint) returns void language plpgsql security definer set search_path=public as $$
declare b bonds; t date:=_today();
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 update bonds set status='active',balance=principal,start_date=t,maturity_date=(t+(tenure_months||' months')::interval)::date,accrued_to=t-1,confirmed_at=now()
  where id=bid and status='awaiting_confirmation' returning * into b;
 if b.id is null then raise exception 'Not awaiting confirmation'; end if;
 insert into ledger_entries(account,entry_type,amount,member_id,note) values('pool','bond_in',b.principal,b.member_id,'bond #'||b.id||' UTR '||coalesce(b.pay_utr,''));
 perform _audit('confirm_bond_payment','bonds',bid::text,jsonb_build_object('amount',b.principal,'utr',b.pay_utr));
 perform _notify(b.member_id,'Bond started','Your bond #'||b.id||' of '||_inr(b.principal)||' started today. It matures on '||to_char(b.maturity_date,'DD Mon YYYY')||'.');
 perform run_queue(); end $$;

create or replace function reject_bond_payment(bid bigint) returns void language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 update bonds set status='awaiting_payment',pay_rejected=true where id=bid and status='awaiting_confirmation' returning member_id into mid;
 if mid is null then raise exception 'Not awaiting confirmation'; end if;
 perform _audit('reject_bond_payment','bonds',bid::text);
 perform _notify(mid,'Bond payment not found','We could not match the UTR for bond #'||bid||'. Please check it and send it again.'); end $$;

create or replace function mark_bond_payout_paid(pid bigint, utr text) returns void language plpgsql security definer set search_path=public as $$
declare p bond_payouts; fromrev bigint;
begin perform _need_owner(); perform pg_advisory_xact_lock(1);
 select * into p from bond_payouts where id=pid and status='due' for update;
 if p.id is null then raise exception 'Not due'; end if;
 if p.kind='interest' then
  fromrev:=least(p.net,greatest(rev_bal(),0));
  if p.net-fromrev>free_pool() then raise exception 'Not enough free cash. Top up the pool first.'; end if;
  if fromrev>0 then insert into ledger_entries(account,entry_type,amount,member_id,note) values('revenue','bond_interest',-fromrev,p.member_id,'bond #'||p.bond_id||' '||coalesce(utr,'')); end if;
  if p.net-fromrev>0 then insert into ledger_entries(account,entry_type,amount,member_id,note) values('pool','bond_interest',-(p.net-fromrev),p.member_id,'bond #'||p.bond_id||' '||coalesce(utr,'')); end if;
 else
  -- this payout is already set aside in free_pool(); check the pool really has the cash
  if p.gross>pool_bal()-coalesce((select sum(principal) from loans where status in('awaiting_signature','awaiting_payout')),0) then raise exception 'Not enough cash in the pool. Wait for repayments or top up.'; end if;
  -- the whole amount leaves the bond; the member receives gross - fee and the fee is kept as revenue
  insert into ledger_entries(account,entry_type,amount,member_id,note) values('pool','bond_out',-p.gross,p.member_id,'bond #'||p.bond_id||' '||coalesce(utr,''));
  if p.fee>0 then insert into ledger_entries(account,entry_type,amount,member_id,note) values('revenue','bond_fee',p.fee,p.member_id,'bond #'||p.bond_id); end if;
 end if;
 update bond_payouts set status='paid',utr=mark_bond_payout_paid.utr,paid_at=now() where id=p.id;
 perform _audit('mark_bond_payout_paid','bond_payouts',pid::text,jsonb_build_object('kind',p.kind,'amount',p.net,'utr',utr));
 perform _notify(p.member_id,'Bond money sent',_inr(p.net)||' was sent to your UPI ('||p.kind||', bond #'||p.bond_id||').'); end $$;

-- 8. Daily job: everything from before, plus bonds (expiry of unpaid bonds, daily interest, month-end payouts, maturity)
create or replace function _bonds_daily() returns void language plpgsql security definer set search_path=public as $$
declare b bonds; t date:=_today(); per text;
begin
 for b in select * from bonds where status in('awaiting_payment') and created_at<=now()-(cfg('queue_expiry_days')||' days')::interval loop
  update bonds set status='expired',closed_at=now() where id=b.id;
  perform _notify(b.member_id,'Bond expired','Bond #'||b.id||' was not paid in time, so it was cancelled.'); end loop;
 for b in select * from bonds where status='active' order by id loop
  perform _bond_accrue(b,t); select * into b from bonds where id=b.id;
  -- one interest payout for every month that has fully ended
  for per in select distinct to_char(d,'YYYY-MM') from bond_accruals where bond_id=b.id and d<date_trunc('month',t)::date order by 1 loop
   if not exists(select 1 from bond_payouts where bond_id=b.id and kind='interest' and period=per) then
    perform _bond_interest_payout(b,per,(to_date(per,'YYYY-MM')+interval '1 month')::date-1); end if; end loop;
  if b.maturity_date<=t then
   perform _bond_interest_payout(b,'final',b.maturity_date);
   if b.balance>0 then insert into bond_payouts(bond_id,member_id,kind,gross,net) values(b.id,b.member_id,'maturity',b.balance,b.balance);
    perform _notify(_owner_id(),'Bond matured','Send '||_inr(b.balance)||' to '||(select full_name from profiles where id=b.member_id)||' (bond #'||b.id||' matured).'); end if;
   update bonds set balance=0,status='closed',closed_reason='matured',closed_at=now() where id=b.id;
   perform _notify(b.member_id,'Bond matured','Bond #'||b.id||' matured. '||_inr(b.balance)||' is on its way to you.');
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
 perform _bonds_daily();
 perform run_queue(); end $$;

-- 9. Rules: bond settings join the owner's Rules screen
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
 if k in('min_loan','start_limit','bond_min') and v<100 then raise exception 'Enter at least ₹1'; end if;
 if k='bond_rate_bps' and v>3600 then raise exception 'Bond interest cannot be more than 36%% a year'; end if;
 if k='bond_early_fee_bps' and v>1000 then raise exception 'Early withdrawal fee cannot be more than 10%%'; end if;
 if k='bonds_enabled' and v not in(0,1) then raise exception 'Enter 1 to turn bonds on or 0 to turn them off'; end if;
 update settings set value=v where key=k;
 perform _audit('update_setting','settings',k,jsonb_build_object('key',k,'old',o,'new',v)); end $$;

-- 10. Who may call what
revoke execute on function bonds_out(), bond_due_pool(), _bond_accrue(bonds,date), _bond_interest_open(bigint,date), _bond_interest_payout(bonds,text,date), _bonds_daily() from public, anon, authenticated;
revoke execute on function invest_bond(bigint,int,text,text), submit_bond_payment(bigint,text), cancel_bond(bigint), withdraw_bond(bigint,bigint),
 confirm_bond_payment(bigint), reject_bond_payment(bigint), mark_bond_payout_paid(bigint,text), free_pool(), fund_summary(), owner_cash(text,bigint), daily_job(), update_setting(text,bigint) from public, anon;
grant execute on function invest_bond(bigint,int,text,text), submit_bond_payment(bigint,text), cancel_bond(bigint), withdraw_bond(bigint,bigint),
 confirm_bond_payment(bigint), reject_bond_payment(bigint), mark_bond_payout_paid(bigint,text), free_pool(), fund_summary(), owner_cash(text,bigint), daily_job(), update_setting(text,bigint) to authenticated;
