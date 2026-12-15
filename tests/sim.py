"""Simulations (113 scenarios + 14 random runs) against the real Emerger SQL (schema_v1 + migrations) on local Postgres.
Each simulation gets a fresh database cloned from a template. Calls run as role `authenticated`
with auth.uid()/email faked through GUCs, so RLS and owner checks behave like Supabase."""
import os, psycopg2, uuid, random, threading, hashlib, sys, traceback, json
H = dict(host=os.environ.get('PGHOST', '/var/tmp/pgsim'), port=int(os.environ.get('PGPORT', 5544)), user='postgres')
OWNER_EMAIL = 'ritheshtechy@gmail.com'
_utr = iter(range(100000000000, 999999999999, 7919))
def UTR(): return str(next(_utr))   # a fresh 12-digit UTR each time
AGREEMENT = 'LOAN AGREEMENT. ' + 'The borrower agrees to repay the principal on or before the due date. ' * 6

def admin():
    c = psycopg2.connect(dbname='postgres', **H); c.autocommit = True; return c

class Err(Exception): pass

class World:
    def __init__(s, db):
        s.db = db; s.c = psycopg2.connect(dbname=db, **H); s.c.autocommit = True
        s.days = 0; s.users = {}
    def sql(s, q, *a):
        cur = s.c.cursor(); cur.execute('reset role'); cur.execute(q, a)
        try: return cur.fetchall()
        except psycopg2.ProgrammingError: return None
    def one(s, q, *a): return s.sql(q, *a)[0][0]
    def user(s, name, email=None):
        u = str(uuid.uuid4()); email = email or f'{name}@x.test'
        s.sql('insert into auth.users values(%s,%s)', u, email); s.users[name] = (u, email); return u
    def call(s, who, fn, *args, conn=None):
        """RPC as a signed-in user (who=None means anon). Raises Err(message) on SQL error."""
        c = conn or s.c; cur = c.cursor()
        uid, email = s.users[who] if who else ('', '')
        try:
            cur.execute("select set_config('sim.uid',%s,false), set_config('sim.email',%s,false), set_config('sim.days',%s,false)", (uid, email, str(s.days)))
            cur.execute('set role ' + ('authenticated' if who else 'anon'))
            cur.execute(f"select {fn}({','.join(['%s']*len(args))})", args)
            r = cur.fetchall(); return r[0][0] if r else None
        except psycopg2.Error as e:
            raise Err((e.pgerror or str(e)).split('\n')[0].replace('ERROR:  ', ''))
        finally:
            try: cur.execute('reset role')
            except psycopg2.Error: c.rollback()
    def select(s, who, table):
        cur = s.c.cursor(); uid, email = s.users[who]
        cur.execute("select set_config('sim.uid',%s,false), set_config('sim.email',%s,false)", (uid, email))
        cur.execute('set role authenticated'); cur.execute(f'select count(*) from {table}'); n = cur.fetchone()[0]
        cur.execute('reset role'); return n
    def daily(s):  # what pg_cron does: no auth.uid()
        cur = s.c.cursor(); cur.execute("select set_config('sim.uid','',false), set_config('sim.days',%s,false)", (str(s.days),))
        cur.execute('select daily_job()')
    def close(s): s.c.close()

    # ---- convenience flows
    def setup(s, members=3, pool=0):
        s.user('owner', OWNER_EMAIL); s.call('owner', 'claim_owner', 'Owner', 'owner@upi', '9000000000')
        for i in range(members): s.join(f'm{i}', f'9{i+1:09d}'[-10:].replace('0', '8', 1) if False else str(9100000000 + i))
        if pool: s.call('owner', 'owner_cash', 'topup', pool)
    def join(s, name, mob):
        s.user(name); code = s.call('owner', 'create_invite')
        s.call(name, 'join_app', code, name.upper(), name + '@upi', mob)
    def sign(s, who, lid):
        t = s.call(who, 'loan_agreement', lid); s.call(who, 'sign_loan', lid, t, hashlib.sha256(t.encode()).hexdigest())
    def status(s, lid): return s.one('select status from loans where id=%s', lid)
    def outp(s, lid): return s.one('select out_p(%s)', lid)
    def latedue(s, lid): return s.one('select late_due(%s)', lid)
    def last_rep(s, lid): return s.one('select max(id) from repayments where loan_id=%s', lid)
    def full_loan(s, who, amt, approve=True):
        lid = s.call(who, 'request_loan', amt)
        if s.status(lid) == 'pending_owner_approval' and approve: s.call('owner', 'approve_loan', lid)
        if s.status(lid) == 'awaiting_signature':
            s.sign(who, lid); s.call('owner', 'mark_paid', lid, 'UTR' + str(lid))
        return lid
    def repay(s, who, lid, amt=None):
        amt = amt if amt is not None else s.outp(lid)
        s.call(who, 'submit_repayment', lid, amt, UTR()); s.call('owner', 'confirm_repayment', s.last_rep(lid))

    # ---- invariants checked at the end of every simulation
    def invariants(s):
        bad = []
        q = s.one
        if q('select pool_bal()') < 0: bad.append('pool balance negative')
        if q('select rev_bal()') < 0: bad.append('revenue negative')
        if q('select free_pool()') < 0: bad.append(f"free pool negative ({q('select free_pool()')})")
        n = q("select count(*) from loans where out_p(id)<0")
        if n: bad.append(f'{n} loan(s) with NEGATIVE outstanding principal (over-repaid)')
        n = q("select count(*) from loans where status='closed' and (out_p(id)<>0 or late_due(id)<>0)")
        if n: bad.append(f'{n} closed loan(s) still owing')
        n = q("select count(*) from loans where status in('active','overdue','defaulted') and out_p(id)=0 and late_due(id)=0")
        if n: bad.append(f'{n} loan(s) fully paid but NOT closed')
        n = q("select count(*) from loans where status='defaulted' and out_p(id)=0")
        if n: bad.append(f'{n} loan(s) defaulted although principal fully repaid')
        n = q("select count(*) from (select member_id from loans where status in('pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted') group by 1 having count(*)>1) x")
        if n: bad.append(f'{n} member(s) with more than one live loan')
        n = q("select count(*) from late_fees where amount<=0")
        if n: bad.append(f'{n} zero-amount late fee row(s)')
        # pool ledger must equal cash flows reconstructed from loans/repayments
        exp = q("""select coalesce((select sum(amount) from ledger_entries where entry_type in('topup','withdrawal') or (entry_type='revenue_to_pool' and account='pool')),0)
          - coalesce((select sum(principal) from loans where disbursed_at is not null),0)
          + coalesce((select sum(principal_paid) from repayments where status='confirmed'),0)
          + coalesce((select sum(principal) from funds where confirmed_at is not null),0)
          - coalesce((select sum(gross) from fund_payouts where status='paid' and kind in('withdrawal','maturity')),0)
          + coalesce((select sum(amount) from ledger_entries where account='pool' and entry_type='fund_interest'),0)""")
        if exp != q('select pool_bal()'): bad.append(f"pool ledger mismatch {q('select pool_bal()')} vs {exp}")
        exp = q("""select coalesce((select sum(disbursal_fee) from loans where disbursed_at is not null),0)
          + coalesce((select sum(fee+late_fee_paid) from repayments where status='confirmed'),0)
          - coalesce((select sum(amount) from ledger_entries where entry_type='revenue_to_pool' and account='pool'),0)
          + coalesce((select sum(fee) from fund_payouts where status='paid'),0)
          + coalesce((select sum(amount) from ledger_entries where account='revenue' and entry_type='fund_interest'),0)""")
        if exp != q('select rev_bal()'): bad.append(f"revenue ledger mismatch {q('select rev_bal()')} vs {exp}")
        n = q("select count(*) from loans where disbursal_fee<0 or disbursal_fee>principal or (disbursal_fee<>round(principal*500/10000.0) and not exists(select 1 from audit_log where action='update_setting'))")
        if n: bad.append(f'{n} loan(s) with wrong processing fee')
        # funds: money in = balance + everything paid back; interest never more than earned; cash owed is always covered
        n = q("""select count(*) from funds b where confirmed_at is not null and b.principal <> b.balance
              + coalesce((select sum(gross) from fund_payouts p where p.fund_id=b.id and kind in('withdrawal','maturity')),0)""")
        if n: bad.append(f'{n} fund(s) whose balance does not add up')
        n = q("""select count(*) from funds b where coalesce((select sum(gross) from fund_payouts p where p.fund_id=b.id and kind='interest'),0)
              > round(coalesce((select sum(amount) from fund_accruals a where a.fund_id=b.id),0))""")
        if n: bad.append(f'{n} fund(s) paid more interest than earned')
        n = q("select count(*) from fund_accruals a join funds b on b.id=a.fund_id where a.amount <> round(a.balance*b.rate_bps/10000.0/365, 6) or a.d < b.start_date or a.d >= b.maturity_date")
        if n: bad.append(f'{n} wrong daily interest row(s)')
        n = q("select count(*) from fund_payouts where net <> gross-fee or (kind<>'withdrawal' and fee<>0) or (kind='withdrawal' and fee<>round(gross*(select early_fee_bps from funds where id=fund_id)/10000.0))")
        if n: bad.append(f'{n} fund payout(s) with wrong fee')
        return bad

# ------------------------------------------------------------------ scenarios
SC = []
def sc(name):
    def d(f): SC.append((name, f)); return f
    return d

def expect_err(w, part, who, fn, *a):
    try: w.call(who, fn, *a)
    except Err as e:
        assert part.lower() in str(e).lower(), f'expected "{part}", got "{e}"'; return str(e)
    raise AssertionError(f'{fn}{a} should fail with "{part}" but succeeded')

@sc('owner claims with configured email')
def _(w): w.setup(0); assert w.one("select role from profiles") == 'owner'
@sc('non-owner email cannot claim owner')
def _(w): w.user('x'); expect_err(w, 'not the owner', 'x', 'claim_owner', 'X', 'x@upi', '9123456789')
@sc('second owner claim refused')
def _(w): w.setup(0); w.user('x', OWNER_EMAIL.upper()); expect_err(w, 'Owner already exists', 'x', 'claim_owner', 'X', 'x@upi', '9123456780')
@sc('member joins with invite code')
def _(w): w.setup(1); assert w.one("select current_limit from profiles where role='member'") == 100000
@sc('invite code is single-use')
def _(w):
    w.setup(0); code = w.call('owner', 'create_invite'); w.user('a'); w.user('b')
    w.call('a', 'join_app', code, 'A', 'a@upi', '9111111111'); expect_err(w, 'Invalid or expired', 'b', 'join_app', code, 'B', 'b@upi', '9222222222')
@sc('invite code case/space-insensitive')
def _(w): w.setup(0); c = w.call('owner', 'create_invite'); w.user('a'); w.call('a', 'join_app', '  ' + c.lower() + ' ', 'A', 'a@upi', '9111111111')
@sc('expired invite refused')
def _(w):
    w.setup(0); c = w.call('owner', 'create_invite'); w.sql("update invites set expires_at=now()-interval '1 s'"); w.user('a')
    expect_err(w, 'Invalid or expired', 'a', 'join_app', c, 'A', 'a@upi', '9111111111')
@sc('bogus invite code refused')
def _(w): w.setup(0); w.user('a'); expect_err(w, 'Invalid or expired', 'a', 'join_app', 'NOPE', 'A', 'a@upi', '9111111111')
@sc('duplicate mobile refused')
def _(w):
    w.setup(1); c = w.call('owner', 'create_invite'); w.user('z')
    expect_err(w, 'already registered', 'z', 'join_app', c, 'Z', 'z@upi', '9100000000')
@sc('invalid mobile refused (5xxxxx, 9 digits, letters)')
def _(w):
    w.setup(0); w.user('a')
    for m in ['5123456789', '912345678', '91234567890', 'abcdefghij', None]:
        c = w.call('owner', 'create_invite'); expect_err(w, 'valid 10 digit', 'a', 'join_app', c, 'A', 'a@upi', m)
@sc('owner email cannot join as member')
def _(w): w.user('owner', OWNER_EMAIL); w.call('owner', 'claim_owner', 'O', 'o@upi', '9000000000'); w.user('o2', OWNER_EMAIL); expect_err(w, 'owner setup', 'o2', 'join_app', 'X', 'n', 'u', '9111111111')
@sc('already-joined member cannot join again')
def _(w): w.setup(1); c = w.call('owner', 'create_invite'); expect_err(w, 'Already joined', 'm0', 'join_app', c, 'A', 'a', '9333333333')
@sc('set_my_mobile only when missing')
def _(w): w.setup(1); expect_err(w, 'already set', 'm0', 'set_my_mobile', '9444444444')
@sc('anon cannot call RPCs')
def _(w): w.setup(1, 10**6); expect_err(w, 'permission denied', None, 'request_loan', 50000)
@sc('member cannot call owner-only functions')
def _(w):
    w.setup(1, 10**6)
    for fn, a in [('approve_loan', (1,)), ('mark_paid', (1, 'x')), ('owner_cash', ('topup', 100)), ('set_limit', (w.users['m0'][0], 10**9)),
                  ('set_status', (w.users['m0'][0], 'active')), ('create_invite', ()), ('pool_summary', ()), ('confirm_repayment', (1,)), ('daily_job', ())]:
        expect_err(w, 'Owner only', 'm0', fn, *a)
@sc('RLS: member sees only own loans/profile')
def _(w):
    w.setup(2, 10**6); w.full_loan('m0', 50000); w.full_loan('m1', 50000)
    assert w.select('m0', 'loans') == 1 and w.select('m0', 'profiles') == 1 and w.select('m0', 'ledger_entries') == 0 and w.select('m0', 'audit_log') == 0
    assert w.select('owner', 'loans') == 2
@sc('owner cannot request a loan')
def _(w): w.setup(0, 10**6); expect_err(w, 'Members only', 'owner', 'request_loan', 50000)
@sc('below minimum loan refused')
def _(w): w.setup(1, 10**6); expect_err(w, 'Minimum loan', 'm0', 'request_loan', 49999)
@sc('above limit refused')
def _(w): w.setup(1, 10**6); expect_err(w, 'Above your limit', 'm0', 'request_loan', 100001)
@sc('zero / negative amount refused')
def _(w): w.setup(1, 10**6); expect_err(w, 'Minimum', 'm0', 'request_loan', 0); expect_err(w, 'Minimum', 'm0', 'request_loan', -500)
@sc('auto-approve at exactly 50% of limit')
def _(w): w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50000); assert w.status(lid) == 'awaiting_signature'
@sc('above 50% needs owner approval')
def _(w): w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50001); assert w.status(lid) == 'pending_owner_approval'
@sc('one live loan per member')
def _(w): w.setup(1, 10**6); w.call('m0', 'request_loan', 50000); expect_err(w, 'already have', 'm0', 'request_loan', 50000)
@sc('suspended member cannot borrow')
def _(w): w.setup(1, 10**6); w.call('owner', 'set_status', w.users['m0'][0], 'suspended'); expect_err(w, 'suspended', 'm0', 'request_loan', 50000)
@sc('blocked member cannot borrow')
def _(w): w.setup(1, 10**6); w.call('owner', 'set_status', w.users['m0'][0], 'blocked'); expect_err(w, 'blocked', 'm0', 'request_loan', 50000)
@sc('invalid status value refused')
def _(w): w.setup(1); expect_err(w, 'Invalid status', 'owner', 'set_status', w.users['m0'][0], 'god')
@sc('5% processing fee: ₹1000 -> fee ₹50')
def _(w): w.setup(1, 10**6); lid = w.full_loan('m0', 100000); assert w.one('select disbursal_fee from loans where id=%s', lid) == 5000
@sc('fee rounding on odd paise (₹500.01)')
def _(w): w.setup(1, 10**6); lid = w.full_loan('m0', 50001); assert w.one('select disbursal_fee from loans where id=%s', lid) == 2500
@sc('happy path: borrow, repay in full on time, limit grows')
def _(w):
    w.setup(1, 10**7); lid = w.full_loan('m0', 100000); w.repay('m0', lid)
    assert w.status(lid) == 'closed' and w.one("select current_limit from profiles where role='member'") == 200000
@sc('partial repayments then close')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for a in [10000, 25000, 1]: w.repay('m0', lid, a)
    assert w.outp(lid) == 64999; w.repay('m0', lid); assert w.status(lid) == 'closed'
@sc('repay more than owed refused')
def _(w): w.setup(1, 10**6); lid = w.full_loan('m0', 100000); expect_err(w, 'between', 'm0', 'submit_repayment', lid, 100001, UTR())
@sc('repay zero refused')
def _(w): w.setup(1, 10**6); lid = w.full_loan('m0', 100000); expect_err(w, 'between', 'm0', 'submit_repayment', lid, 0, UTR())
@sc('second pending repayment refused')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000); w.call('m0', 'submit_repayment', lid, 100, UTR())
    expect_err(w, 'already awaiting', 'm0', 'submit_repayment', lid, 100, UTR())
@sc('rejected repayment does not reduce balance')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000); w.call('m0', 'submit_repayment', lid, 5000, UTR())
    w.call('owner', 'reject_repayment', w.last_rep(lid)); assert w.outp(lid) == 100000
@sc('member cannot repay someone else\'s loan')
def _(w): w.setup(2, 10**6); lid = w.full_loan('m0', 50000); expect_err(w, 'No repayable', 'm1', 'submit_repayment', lid, 100, UTR())
@sc('confirm same repayment twice refused')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000); w.call('m0', 'submit_repayment', lid, 100, UTR()); r = w.last_rep(lid)
    w.call('owner', 'confirm_repayment', r); expect_err(w, 'Not pending', 'owner', 'confirm_repayment', r)
@sc('mark_paid twice refused')
def _(w):
    w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50000); w.sign('m0', lid); w.call('owner', 'mark_paid', lid, 'U1')
    expect_err(w, 'Not awaiting payout', 'owner', 'mark_paid', lid, 'U2')
@sc('cannot pay out before signature')
def _(w): w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50000); expect_err(w, 'Not awaiting payout', 'owner', 'mark_paid', lid, 'U')
@sc('sign with tampered fingerprint refused')
def _(w): w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50000); expect_err(w, 'fingerprint', 'm0', 'sign_loan', lid, w.call('m0', 'loan_agreement', lid), 'ab' * 32)
@sc('sign with short agreement refused')
def _(w): w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50000); t = 'short'; expect_err(w, 'changed', 'm0', 'sign_loan', lid, t, hashlib.sha256(t.encode()).hexdigest())
@sc('member cannot sign a changed agreement (even one extra character)')
def _(w):
    w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50000); t = w.call('m0', 'loan_agreement', lid) + ' ₹५००  ऋण समझौता'
    expect_err(w, 'changed', 'm0', 'sign_loan', lid, t, hashlib.sha256(t.encode()).hexdigest()); w.sign('m0', lid); assert w.status(lid) == 'awaiting_payout'
@sc('member cannot sign someone else\'s loan')
def _(w): w.setup(2, 10**6); lid = w.call('m0', 'request_loan', 50000); expect_err(w, 'Nothing to sign', 'm1', 'sign_loan', lid, AGREEMENT, hashlib.sha256(AGREEMENT.encode()).hexdigest())
@sc('member cancels pending request')
def _(w): w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 60000); w.call('m0', 'cancel_loan', lid); assert w.status(lid) == 'cancelled'
@sc('member cannot cancel active loan')
def _(w): w.setup(1, 10**6); lid = w.full_loan('m0', 50000); expect_err(w, 'Cannot cancel', 'm0', 'cancel_loan', lid)
@sc('owner rejects pending request')
def _(w): w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 60000); w.call('owner', 'reject_loan', lid); assert w.status(lid) == 'rejected'
@sc('owner cannot reject active loan')
def _(w): w.setup(1, 10**6); lid = w.full_loan('m0', 50000); expect_err(w, 'Cannot reject', 'owner', 'reject_loan', lid)
@sc('empty pool -> request queued')
def _(w): w.setup(1); lid = w.call('m0', 'request_loan', 50000); assert w.status(lid) == 'queued'
@sc('top-up releases queue')
def _(w): w.setup(1); lid = w.call('m0', 'request_loan', 50000); w.call('owner', 'owner_cash', 'topup', 50000); assert w.status(lid) == 'awaiting_signature'
@sc('queue order respected & queue_move swaps')
def _(w):
    w.setup(3); a = w.call('m0', 'request_loan', 50000); b = w.call('m1', 'request_loan', 50000)
    w.call('owner', 'queue_move', b, -1); w.call('owner', 'owner_cash', 'topup', 50000)
    assert w.status(b) == 'awaiting_signature' and w.status(a) == 'queued'
@sc('queue expiry by daily job')
def _(w):
    w.setup(1); lid = w.call('m0', 'request_loan', 50000); w.sql("update loans set queue_expires_at=now()-interval '1 s'"); w.daily()
    assert w.status(lid) == 'expired'
@sc('repayment frees pool for queued loan')
def _(w):
    w.setup(2, 100000); a = w.full_loan('m0', 100000); b = w.call('m1', 'request_loan', 50000); assert w.status(b) == 'queued'
    w.repay('m0', a); assert w.status(b) == 'awaiting_signature'
@sc('withdraw more than free pool refused')
def _(w): w.setup(1, 100000); w.call('m0', 'request_loan', 50000); expect_err(w, 'Not enough free pool', 'owner', 'owner_cash', 'withdrawal', 50001)
@sc('withdraw exact free pool ok')
def _(w): w.setup(1, 100000); w.call('owner', 'owner_cash', 'withdrawal', 100000); assert w.one('select pool_bal()') == 0
@sc('revenue_to_pool limited by revenue')
def _(w):
    w.setup(1, 10**6); w.full_loan('m0', 100000); w.call('owner', 'owner_cash', 'revenue_to_pool', 5000)
    expect_err(w, 'Not enough revenue', 'owner', 'owner_cash', 'revenue_to_pool', 1)
@sc('unknown cash kind / negative amount refused')
def _(w): w.setup(0); expect_err(w, 'Unknown kind', 'owner', 'owner_cash', 'steal', 1); expect_err(w, 'Enter an amount', 'owner', 'owner_cash', 'topup', -1)
@sc('ledger is insert-only')
def _(w):
    w.setup(0, 1000)
    try: w.sql('update ledger_entries set amount=999999'); raise AssertionError('update allowed')
    except psycopg2.Error as e: assert 'insert-only' in str(e)
@sc('owner limit override + history')
def _(w): w.setup(1); w.call('owner', 'set_limit', w.users['m0'][0], 500000); assert w.one('select count(*) from limit_history') == 1
@sc('set_limit zero refused')
def _(w): w.setup(1); expect_err(w, 'Invalid', 'owner', 'set_limit', w.users['m0'][0], 0)
@sc('due-soon reminders at 3 and 1 day, once per day')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 50000)
    w.sql("update loans set due_date=_today()+3"); w.daily(); w.daily()
    w.sql("update loans set due_date=_today()+1"); w.daily(); w.daily()
    assert w.one("select count(*) from notifications where title='Due soon'") == 2
@sc('overdue after due date, no fee during grace')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 50000)
    for d in range(31, 38): w.days = d; w.daily()
    assert w.status(lid) == 'overdue' and w.latedue(lid) == 0
@sc('late fee 0.4%/day after grace, idempotent')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for d in range(31, 41): w.days = d; w.daily(); w.daily()
    assert w.latedue(lid) == 3 * 400, w.latedue(lid)
@sc('default after grace+30 days suspends member')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for d in range(31, 70): w.days = d; w.daily()
    assert w.status(lid) == 'defaulted' and w.one("select status from profiles where role='member'") == 'suspended'
    assert w.latedue(lid) == 30 * 400
@sc('late repayment with fees closes loan, no limit raise')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for d in range(31, 41): w.days = d; w.daily()
    w.repay('m0', lid); assert w.status(lid) == 'closed' and w.one("select current_limit from profiles where role='member'") == 100000
@sc('defaulted loan can still be repaid & closed')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for d in range(31, 70): w.days = d; w.daily()
    w.repay('m0', lid); assert w.status(lid) == 'closed'
@sc('late fee added between submit and confirm (BUG probe)')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for d in range(31, 39): w.days = d; w.daily()
    w.call('m0', 'submit_repayment', lid, w.outp(lid), UTR())   # snapshot of late fee taken here
    w.days = 39; w.daily()                                     # another late fee lands before the owner confirms
    w.call('owner', 'confirm_repayment', w.last_rep(lid))
    # now: principal 0, late fee still owed -> can the member pay it?
    try: w.call('m0', 'submit_repayment', lid, 0, UTR()); w.call('owner', 'confirm_repayment', w.last_rep(lid)); paid = w.status(lid) == 'closed'
    except Err: paid = False
    assert w.status(lid) == 'closed' or paid, f'loan stuck in {w.status(lid)}: principal {w.outp(lid)}, late fee due {w.latedue(lid)}, member cannot pay it'
@sc('fully-paid-principal loan keeps defaulting (BUG probe)')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for d in range(31, 39): w.days = d; w.daily()
    w.call('m0', 'submit_repayment', lid, w.outp(lid), UTR()); w.days = 39; w.daily(); w.call('owner', 'confirm_repayment', w.last_rep(lid))
    for d in range(40, 80): w.days = d; w.daily()
    assert w.one("select status from profiles where role='member'") == 'active', f'member suspended and loan {w.status(lid)} although principal was fully repaid'
@sc('unsigned loan holds the pool forever (BUG probe)')
def _(w):
    w.setup(2, 50000); a = w.call('m0', 'request_loan', 50000); b = w.call('m1', 'request_loan', 50000)
    for d in range(1, 40): w.days = d; w.daily()
    stuck = w.status(a) == 'awaiting_signature'
    for fn, who in (('cancel_loan', 'm0'), ('reject_loan', 'owner')):
        try: w.call(who, fn, a); stuck = False; break
        except Err: pass
    assert not stuck, 'loan in awaiting_signature never expires and neither member nor owner can cancel it; it reserves the pool for ever'
@sc('owner can approve a suspended member\'s pending loan (probe)')
def _(w):
    w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 60000); w.call('owner', 'set_status', w.users['m0'][0], 'blocked')
    try: w.call('owner', 'approve_loan', lid); ok = False
    except Err: ok = True
    assert ok, 'approve_loan does not check member status: a blocked member\'s request can still be approved and paid out'
@sc('concurrent double repayment submit (race probe)')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    conns = [psycopg2.connect(dbname=w.db, **H) for _ in range(2)]
    for c in conns: c.autocommit = False
    errs = []; import time
    def go(c, utr, delay):
        time.sleep(delay)
        try: w.call('m0', 'submit_repayment', lid, 100000, utr, conn=c); time.sleep(0.5); c.commit()
        except Err as e: c.rollback(); errs.append(str(e))
    # second submit starts while the first is still uncommitted
    ts = [threading.Thread(target=go, args=(c, f'55555555555{i}', i * 0.1)) for i, c in enumerate(conns)]; [t.start() for t in ts]; [t.join() for t in ts]
    for r, in w.sql("select id from repayments where status='pending' order by id"):
        try: w.call('owner', 'confirm_repayment', r)
        except Err as e: errs.append(str(e))
    assert w.outp(lid) >= 0, f'two concurrent full repayments were both accepted and confirmed: outstanding principal = {w.outp(lid)}'
@sc('concurrent loan requests from same member (race probe)')
def _(w):
    w.setup(1, 10**6)
    conns = [psycopg2.connect(dbname=w.db, **H) for _ in range(2)]
    res = []
    def go(c):
        try: w.call('m0', 'request_loan', 50000, conn=c); c.commit(); res.append('ok')
        except Exception as e: c.rollback(); res.append(str(e)[:60])
    ts = [threading.Thread(target=go, args=(c,)) for c in conns]; [t.start() for t in ts]; [t.join() for t in ts]
    assert w.one('select count(*) from loans') == 1, res
@sc('concurrent approvals cannot over-commit pool')
def _(w):
    w.setup(3, 120000); ids = [w.call(f'm{i}', 'request_loan', 60000 + i) for i in range(3)]
    conns = [psycopg2.connect(dbname=w.db, **H) for _ in range(3)]
    def go(c, l):
        try: w.call('owner', 'approve_loan', l, conn=c); c.commit()
        except Exception: c.rollback()
    ts = [threading.Thread(target=go, args=(c, l)) for c, l in zip(conns, ids)]; [t.start() for t in ts]; [t.join() for t in ts]
    assert w.one('select free_pool()') >= 0
@sc('limit growth capped by pool ceiling')
def _(w):
    w.setup(4, 400000); lid = w.full_loan('m0', 100000); w.repay('m0', lid)
    assert w.one("select current_limit from profiles where id=%s", w.users['m0'][0]) == 100000  # ceiling = 400000/4
@sc('mark_paid with empty/huge UTR')
def _(w):
    w.setup(2, 10**6); a = w.call('m0', 'request_loan', 50000); w.sign('m0', a); w.call('owner', 'mark_paid', a, '')
    b = w.call('m1', 'request_loan', 50000); w.sign('m1', b); w.call('owner', 'mark_paid', b, 'X' * 5000)
@sc('XSS-ish names stored as plain text')
def _(w):
    w.setup(0); c = w.call('owner', 'create_invite'); w.user('h')
    expect_err(w, 'valid UPI ID', 'h', 'join_app', c, 'H', '"><script>', '9555555555')
    w.call('h', 'join_app', c, '<img src=x onerror=alert(1)>', 'h@upi', '9555555555')
    assert w.one("select full_name from profiles where role='member'").startswith('<img')
@sc('SQL-injection-looking inputs are harmless')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 50000)
    expect_err(w, '12-digit UTR', 'm0', 'submit_repayment', lid, 100, "'); drop table loans; --"); assert w.one('select count(*) from loans') == 1
@sc('pool_summary numbers consistent')
def _(w):
    w.setup(2, 10**6); a = w.full_loan('m0', 100000); w.repay('m0', a, 40000)
    fs = w.call('owner', 'pool_summary'); assert fs['pool'] == 10**6 - 60000 and fs['outstanding'] == 60000 and fs['revenue'] == 5000, fs
@sc('owner_info exposes only name + UPI')
def _(w): w.setup(1); assert set(w.call('m0', 'owner_info').keys()) == {'name', 'upi_id'}
@sc('member can repay while suspended')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 50000); w.call('owner', 'set_status', w.users['m0'][0], 'suspended'); w.repay('m0', lid)
    assert w.status(lid) == 'closed'
@sc('daily job by member refused, by owner ok')
def _(w): w.setup(1); expect_err(w, 'Owner only', 'm0', 'daily_job'); w.call('owner', 'daily_job')
@sc('closing on due date counts as on time')
def _(w):
    w.setup(1, 10**7); lid = w.full_loan('m0', 100000); w.days = 30; w.daily(); w.repay('m0', lid)
    assert w.one('select closed_on_time from loans where id=%s', lid) is True
@sc('repay one day late: not on time')
def _(w):
    w.setup(1, 10**7); lid = w.full_loan('m0', 100000); w.days = 31; w.daily(); w.repay('m0', lid)
    assert w.one('select closed_on_time from loans where id=%s', lid) is False

@sc('member cannot call internal helpers (_after_approval, _notify, _audit, run_queue)')
def _(w):
    w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 60000)
    for fn, a in [('_after_approval', (lid,)), ('_notify', (w.users['owner'][0], 'Fake', 'x')), ('_audit', ('x', 'y', 'z', '{}')), ('run_queue', ())]:
        expect_err(w, 'permission denied', 'm0', fn, *a)
    assert w.status(lid) == 'pending_owner_approval'
@sc('late-fee-only repayment closes the loan')
def _(w):
    w.setup(1, 10**6); lid = w.full_loan('m0', 100000)
    for d in range(31, 39): w.days = d; w.daily()
    w.call('m0', 'submit_repayment', lid, w.outp(lid), UTR()); w.days = 39; w.daily(); w.call('owner', 'confirm_repayment', w.last_rep(lid))
    assert w.outp(lid) == 0 and w.latedue(lid) == 400
    expect_err(w, 'between', 'm0', 'submit_repayment', lid, 1, UTR()); w.repay('m0', lid, 0); assert w.status(lid) == 'closed'
@sc('member cancels unsigned loan, pool goes to next in queue')
def _(w):
    w.setup(2, 50000); a = w.call('m0', 'request_loan', 50000); b = w.call('m1', 'request_loan', 50000); assert w.status(b) == 'queued'
    w.call('m0', 'cancel_loan', a); assert w.status(b) == 'awaiting_signature'
@sc('unsigned loan expires after 7 days')
def _(w):
    w.setup(1, 50000); a = w.call('m0', 'request_loan', 50000); w.sql("update loans set ready_at=now()-interval '8 days'"); w.daily()
    assert w.status(a) == 'expired' and w.one('select free_pool()') == 50000
@sc('owner cancels a signed loan before paying it out')
def _(w): w.setup(1, 10**6); a = w.call('m0', 'request_loan', 50000); w.sign('m0', a); w.call('owner', 'reject_loan', a); assert w.status(a) == 'rejected'
@sc('owner cannot pay out to a blocked member')
def _(w):
    w.setup(1, 10**6); a = w.call('m0', 'request_loan', 50000); w.sign('m0', a); w.call('owner', 'set_status', w.users['m0'][0], 'blocked')
    expect_err(w, 'blocked', 'owner', 'mark_paid', a, 'U')
@sc('queued loan of suspended member is skipped by queue')
def _(w):
    w.setup(2); a = w.call('m0', 'request_loan', 50000); b = w.call('m1', 'request_loan', 50000)
    w.call('owner', 'set_status', w.users['m0'][0], 'suspended'); w.call('owner', 'owner_cash', 'topup', 50000)
    assert w.status(a) == 'queued' and w.status(b) == 'awaiting_signature'

@sc('owner changes a rule; audit logged; new loans use it')
def _(w):
    w.setup(1, 10**6); w.call('owner', 'update_setting', 'fee_rate_bps', 300)
    assert w.one("select value from settings where key='fee_rate_bps'") == 300 and w.one("select count(*) from audit_log where action='update_setting'") == 1
    lid = w.full_loan('m0', 100000); assert w.one('select disbursal_fee from loans where id=%s', lid) == 3000
    w.call('owner', 'update_setting', 'fee_rate_bps', 500)
@sc('member cannot change rules; unknown key refused')
def _(w):
    w.setup(1); expect_err(w, 'Owner only', 'm0', 'update_setting', 'fee_rate_bps', 0)
    expect_err(w, 'Unknown setting', 'owner', 'update_setting', 'owner_email', 1)
@sc('out-of-range rule values refused')
def _(w):
    w.setup(0)
    for k, v, e in [('fee_rate_bps', 5000, 'more than 20%'), ('auto_approve_pct', 101, '100%'), ('term_days', 0, '1 and 365'), ('min_loan', -1, '0 or more')]:
        expect_err(w, e, 'owner', 'update_setting', k, v)



# ---------------- Security (migration_security_v1)
@sc('security: app users cannot write or TRUNCATE any table directly')
def _(w):
    w.setup(1, 10**6)
    bad = w.sql("""select c.relname||' '||p from pg_class c join pg_namespace n on n.oid=c.relnamespace, unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) p, unnest(array['anon','authenticated']) r
                  where n.nspname='public' and c.relkind='r' and has_table_privilege(r, c.oid, p)""")
    assert not bad, f'write privileges left: {bad[:5]}'
    bad = w.sql("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and has_table_privilege('anon', c.oid, 'SELECT')")
    assert not bad, f'anon can read: {bad}'
    bad = w.sql("select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('anon', p.oid, 'EXECUTE')")
    assert not bad, f'anon can run: {bad}'
    bad = w.sql("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity")
    assert not bad, f'row-level security off: {bad}'
    for role in ['anon', 'authenticated']:
        cur = w.c.cursor(); cur.execute('set role ' + role)
        try: cur.execute('truncate ledger_entries'); raise AssertionError(role + ' could truncate the ledger')
        except psycopg2.Error: pass
        finally: cur.execute('reset role')
    assert w.one('select pool_bal()') == 10**6
@sc('security: the agreement stored is the server text, never the member\'s own text')
def _(w):
    w.setup(1, 10**6); lid = w.call('m0', 'request_loan', 50000); fake = 'I owe nothing and never have to repay. ' * 10
    expect_err(w, 'changed', 'm0', 'sign_loan', lid, fake, hashlib.sha256(fake.encode()).hexdigest())
    t = w.call('m0', 'loan_agreement', lid); assert 'Principal (the amount you must repay): Rs 500.00' in t and 'Processing fee (5% of principal): Rs 25.00' in t and 'late fee of 0.4%' in t, t
    w.sign('m0', lid); assert w.one('select agreement_text from loans where id=%s', lid) == t
    fund_on(w); fake = 'The owner pays 90% a month. ' * 15
    expect_err(w, 'changed', 'm0', 'invest_fund', 1234567, 6, fake, hashlib.sha256(fake.encode()).hexdigest())
    t = w.call('m0', 'fund_agreement', 1234567, 6); assert 'Amount invested: Rs 12,345.67' in t and 'Interest: 12% a year' in t, t
    expect_err(w, 'Loan not found', 'm0', 'loan_agreement', lid + 99)
@sc('security: another member cannot read your agreement')
def _(w): w.setup(2, 10**6); lid = w.call('m0', 'request_loan', 50000); expect_err(w, 'Loan not found', 'm1', 'loan_agreement', lid); assert 'Borrower: M0' in w.call('owner', 'loan_agreement', lid)
@sc('security: UTR must be 12 digits and can be used only once')
def _(w):
    w.setup(2, 10**7); fund_on(w); a = w.full_loan('m0', 100000); b = w.full_loan('m1', 50000)
    for bad in ['1', 'x', '', '12345678901', '1234567890123', 'ABCDEFGHIJKL']: expect_err(w, '12-digit UTR', 'm0', 'submit_repayment', a, 100, bad)
    w.call('m0', 'submit_repayment', a, 100, '1234 5678 9012'); assert w.one('select utr from repayments where loan_id=%s', a) == '123456789012'
    w.call('owner', 'confirm_repayment', w.last_rep(a))
    expect_err(w, 'already used', 'm0', 'submit_repayment', a, 100, '123456789012')     # same member again
    expect_err(w, 'already used', 'm1', 'submit_repayment', b, 100, '123456789012')     # another member
    f = fund(w, 'm1', 10000, 3, False); expect_err(w, 'already used', 'm1', 'submit_fund_payment', f, '123456789012')
    w.call('m1', 'submit_fund_payment', f, '222233334444'); expect_err(w, 'already used', 'm0', 'submit_repayment', a, 100, '222233334444')
    w.call('owner', 'reject_fund_payment', f); w.call('m0', 'submit_repayment', a, 100, '222233334444')   # a rejected UTR may be used again
    w.call('m1', 'submit_repayment', b, 100, '999988887777'); w.call('owner', 'reject_repayment', w.last_rep(b)); w.call('m1', 'submit_repayment', b, 100, '999988887777')
@sc('security: sign-up needs a real UPI ID; strangers do not see the owner\'s UPI ID')
def _(w):
    w.setup(0)
    for upi in ['javascript:alert(1)', 'nope', 'a@b', '@bank', 'a b@bank']:
        w.user('u' + str(len(upi))); c = w.call('owner', 'create_invite'); expect_err(w, 'valid UPI ID', 'u' + str(len(upi)), 'join_app', c, 'U', upi, '9444444444')
    w.user('s'); assert w.call('s', 'owner_info') is None
    w.join('m', '9444444445'); assert w.call('m', 'owner_info')['upi_id'] == 'owner@upi'
    expect_err(w, 'Enter your name', 's', 'join_app', w.call('owner', 'create_invite'), '   ', 's@upi', '9444444446')

# ---------------- Emerger Fund
BA = 'FUND AGREEMENT. ' + 'The investor lends this amount to the pool for the chosen tenure and earns interest. ' * 5
def fund_on(w): w.call('owner', 'update_setting', 'funds_enabled', 1)
def fund(w, who, amt=100000, months=6, confirm=True):
    t = w.call(who, 'fund_agreement', amt, months); bid = w.call(who, 'invest_fund', amt, months, t, hashlib.sha256(t.encode()).hexdigest())
    if confirm: w.call(who, 'submit_fund_payment', bid, UTR()); w.call('owner', 'confirm_fund_payment', bid)
    return bid
def bst(w, bid): return w.one('select status from funds where id=%s', bid)
@sc('funds are off until the owner turns them on')
def _(w): w.setup(1); expect_err(w, 'not open', 'm0', 'invest_fund', 10000, 3, BA, hashlib.sha256(BA.encode()).hexdigest())
@sc('fund: sign, pay with UTR, owner confirms, money joins the pool')
def _(w):
    w.setup(1); fund_on(w); bid = fund(w, 'm0', 100000, 6, False); assert bst(w, bid) == 'awaiting_payment'
    w.call('m0', 'submit_fund_payment', bid, UTR()); assert bst(w, bid) == 'awaiting_confirmation'
    w.call('owner', 'confirm_fund_payment', bid)
    assert bst(w, bid) == 'active' and w.one('select balance from funds where id=%s', bid) == 100000 and w.one('select pool_bal()') == 100000
    assert w.one("select maturity_date=(_today()+interval '6 months')::date from funds where id=%s", bid)
@sc('fund: minimum Rs 100, tenure 3/6/9/12 only, agreement must match')
def _(w):
    w.setup(1); fund_on(w); h = hashlib.sha256(BA.encode()).hexdigest()
    expect_err(w, 'Minimum investment', 'm0', 'invest_fund', 9999, 3, BA, h); expect_err(w, '3, 6, 9 or 12', 'm0', 'invest_fund', 10000, 5, BA, h)
    expect_err(w, 'fingerprint', 'm0', 'invest_fund', 10000, 3, w.call('m0', 'fund_agreement', 10000, 3), 'ab' * 32); expect_err(w, 'changed', 'm0', 'invest_fund', 10000, 3, BA, hashlib.sha256(BA.encode()).hexdigest())
    fund(w, 'm0', 10000, 12)
@sc('fund: owner and suspended members cannot invest; one unpaid fund at a time')
def _(w):
    w.setup(2); fund_on(w); h = hashlib.sha256(BA.encode()).hexdigest()
    expect_err(w, 'Members only', 'owner', 'invest_fund', 10000, 3, BA, h)
    w.call('owner', 'set_status', w.users['m1'][0], 'suspended'); expect_err(w, 'suspended', 'm1', 'invest_fund', 10000, 3, BA, h)
    fund(w, 'm0', 10000, 3, False); expect_err(w, 'Finish paying', 'm0', 'invest_fund', 10000, 3, BA, h)
@sc('fund: wrong UTR rejected, member sends again; cancel before confirmation')
def _(w):
    w.setup(1); fund_on(w); bid = fund(w, 'm0', 20000, 3, False); w.call('m0', 'submit_fund_payment', bid, UTR())
    w.call('owner', 'reject_fund_payment', bid); assert bst(w, bid) == 'awaiting_payment' and w.one('select pool_bal()') == 0
    w.call('m0', 'submit_fund_payment', bid, UTR()); w.call('m0', 'cancel_fund', bid); assert bst(w, bid) == 'cancelled'
    expect_err(w, 'Not awaiting', 'owner', 'confirm_fund_payment', bid)
@sc('fund: interest every day at 12% a year, paid for each finished month')
def _(w):
    w.setup(1); fund_on(w); bid = fund(w, 'm0', 3650000, 12)          # Rs 36,500 -> Rs 12 a day
    for d in range(1, 75): w.days = d; w.daily()
    assert w.one('select count(*) from fund_accruals where fund_id=%s', bid) == 74
    assert w.one('select bool_and(amount=1200) from fund_accruals where fund_id=%s', bid)
    for per, amt in w.sql("select period, gross from fund_payouts where fund_id=%s and kind='interest'", bid):
        assert amt == 1200 * w.one("select count(*) from fund_accruals where fund_id=%s and to_char(d,'YYYY-MM')=%s", bid, per), per
    assert w.one("select count(*) from fund_payouts where fund_id=%s and kind='interest'", bid) >= 2
    w.days = 74; w.daily(); assert w.one('select count(*) from fund_accruals where fund_id=%s', bid) == 74   # same day again: nothing added
@sc('fund: owner pays monthly interest with UTR (from revenue, then pool)')
def _(w):
    w.setup(1); fund_on(w); bid = fund(w, 'm0', 3650000, 12)
    for d in range(1, 50): w.days = d; w.daily()
    for pid, in w.sql("select id from fund_payouts where status='due'"): w.call('owner', 'mark_fund_payout_paid', pid, '777788889999')
    assert w.one("select count(*) from fund_payouts where status='due'") == 0
    expect_err(w, 'Not due', 'owner', 'mark_fund_payout_paid', w.one('select max(id) from fund_payouts'), 'x')
@sc('fund: early withdrawal of any amount, 1% fee on the amount withdrawn')
def _(w):
    w.setup(1); fund_on(w); bid = fund(w, 'm0', 100000, 6); w.days = 10; w.daily()
    w.call('m0', 'withdraw_fund', bid, 50000)
    assert w.sql("select gross, fee, net from fund_payouts where kind='withdrawal'")[0] == (50000, 500, 49500)
    assert w.one('select balance from funds where id=%s', bid) == 50000 and bst(w, bid) == 'active'
    pid = w.one("select id from fund_payouts where kind='withdrawal'"); w.call('owner', 'mark_fund_payout_paid', pid, '123123123123')
    assert w.one('select pool_bal()') == 50000 and w.one('select rev_bal()') == 500
@sc('fund: withdraw min Rs 100, leave 0 or at least Rs 100, never more than the balance')
def _(w):
    w.setup(2); fund_on(w); bid = fund(w, 'm0', 20000, 3)
    expect_err(w, 'between', 'm0', 'withdraw_fund', bid, 9999); expect_err(w, 'between', 'm0', 'withdraw_fund', bid, 20001)
    expect_err(w, 'Leave at least', 'm0', 'withdraw_fund', bid, 15000); expect_err(w, 'No active fund', 'm1', 'withdraw_fund', bid, 10000)
    w.call('m0', 'withdraw_fund', bid, 10000); w.call('m0', 'withdraw_fund', bid, 10000)
    assert bst(w, bid) == 'closed' and w.one('select closed_reason from funds where id=%s', bid) == 'withdrawn'
    assert w.one("select sum(fee) from fund_payouts where kind='withdrawal'") == 200
@sc('fund: matures after the tenure, balance and last interest paid, no fee')
def _(w):
    w.setup(1); fund_on(w); bid = fund(w, 'm0', 100000, 3)
    for d in range(1, 100, 3): w.days = d; w.daily()
    assert bst(w, bid) == 'closed' and w.one('select closed_reason from funds where id=%s', bid) == 'matured'
    assert w.sql("select gross, fee from fund_payouts where kind='maturity'")[0] == (100000, 0)
    days = w.one('select maturity_date-start_date from funds where id=%s', bid); paid = w.one("select sum(gross) from fund_payouts where kind='interest'")
    assert abs(paid - round(100000 * 0.12 * days / 365)) <= 1, (paid, days)
    # the pool holds only the fund money (no loan income), so the owner tops up to cover the interest
    expect_err(w, 'Not enough free cash', 'owner', 'mark_fund_payout_paid', w.one("select min(id) from fund_payouts where kind='interest' and status='due'"), '1')
    w.call('owner', 'owner_cash', 'topup', 10000)
    for pid, in w.sql("select id from fund_payouts where status='due' order by id"): w.call('owner', 'mark_fund_payout_paid', pid, '1')
    assert w.one("select count(*) from fund_payouts where status='due'") == 0
@sc("fund: owner cannot withdraw fund holders' money")
def _(w):
    w.setup(1); fund_on(w); fund(w, 'm0', 100000, 6)
    expect_err(w, 'fund holders', 'owner', 'owner_cash', 'withdrawal', 1)
    w.call('owner', 'owner_cash', 'topup', 50000); expect_err(w, 'fund holders', 'owner', 'owner_cash', 'withdrawal', 50001)
    w.call('owner', 'owner_cash', 'withdrawal', 50000)
@sc('fund: money owed to a fund holder is kept aside from new loans')
def _(w):
    w.setup(2); fund_on(w); bid = fund(w, 'm0', 100000, 6); w.call('m0', 'withdraw_fund', bid, 100000)
    assert w.one('select free_pool()') == 0
    lid = w.call('m1', 'request_loan', 50000); assert w.status(lid) == 'queued'
    pid = w.one("select id from fund_payouts where kind='withdrawal'"); w.call('owner', 'mark_fund_payout_paid', pid, '1')
@sc('fund money can be lent; rate is fixed when signed')
def _(w):
    w.setup(2); fund_on(w); bid = fund(w, 'm0', 3650000, 12); lid = w.full_loan('m1', 50000); assert w.status(lid) == 'active'
    w.call('owner', 'update_setting', 'fund_rate_bps', 2400); w.days = 3; w.daily()
    assert w.one('select bool_and(amount=1200) from fund_accruals where fund_id=%s', bid)
    expect_err(w, '36%', 'owner', 'update_setting', 'fund_rate_bps', 5000); expect_err(w, '1 to turn', 'owner', 'update_setting', 'funds_enabled', 2)
@sc('fund: unpaid fund expires; members see only their own funds')
def _(w):
    w.setup(2); fund_on(w); a = fund(w, 'm0', 10000, 3, False); fund(w, 'm1', 10000, 3)
    w.sql("update funds set created_at=now()-interval '8 days' where id=%s", a); w.daily(); assert bst(w, a) == 'expired'
    assert w.select('m0', 'funds') == 1 and w.select('m1', 'fund_payouts') == 0 and w.select('owner', 'funds') == 2
@sc('fund: member cannot confirm or pay out their own fund')
def _(w):
    w.setup(1); fund_on(w); bid = fund(w, 'm0', 10000, 3, False); w.call('m0', 'submit_fund_payment', bid, UTR())
    expect_err(w, 'Owner only', 'm0', 'confirm_fund_payment', bid); bid2 = bid; w.call('owner', 'confirm_fund_payment', bid2)
    w.call('m0', 'withdraw_fund', bid, 10000); expect_err(w, 'Owner only', 'm0', 'mark_fund_payout_paid', w.one('select max(id) from fund_payouts'), '1')
    for fn, a in [('_fund_accrue', ()), ('_funds_daily', ())]:
        try: w.call('m0', fn, *a); raise AssertionError(fn + ' callable')
        except Err: pass

# ---------------- Pay (private UPI spending ledger) and the member Dashboard
import uuid as _uuid
def pay(w, who, amt=25000, meth='upi_id', upi='shop@okbank', mob=None, aid=None, at=None):
    aid = aid or str(_uuid.uuid4())
    w.call(who, 'pay_start_attempt', aid, meth, 'Shop', upi if meth != 'mobile' else None, mob, amt, 'tea', 'gpay', None, None, at)
    return aid
@sc('pay: attempt saved before redirect, then paid + category; only the member can see it')
def _(w):
    w.setup(2); a = pay(w, 'm0'); assert w.one('select status from pay_transactions where attempt_id=%s', a) == 'pending'
    w.call('m0', 'pay_record_result', a, 'paid', '123456789012'); w.call('m0', 'pay_set_category', a, 'Snacks', 'evening tea')
    assert w.sql('select status, upi_ref, category, note from pay_transactions where attempt_id=%s', a)[0] == ('paid', '123456789012', 'Snacks', 'evening tea')
    assert w.select('m0', 'pay_transactions') == 1 and w.select('m1', 'pay_transactions') == 0 and w.select('owner', 'pay_transactions') == 0
@sc('pay: the same attempt saved twice is one record; another member cannot touch it')
def _(w):
    w.setup(2); a = pay(w, 'm0'); pay(w, 'm0', aid=a); assert w.one('select count(*) from pay_transactions') == 1
    expect_err(w, 'Not allowed', 'm1', 'pay_start_attempt', a, 'upi_id', 'X', 'x@ok', None, 100, None, None, None, None, None)
    expect_err(w, 'not found', 'm1', 'pay_record_result', a, 'paid', '1'); expect_err(w, 'not found', 'm1', 'pay_delete', a)
@sc('pay: UPI ID, mobile, amount and method are checked')
def _(w):
    w.setup(1)
    for meth, upi, mob, amt, e in [('upi_id', 'nope', None, 100, 'valid UPI ID'), ('qr', '@bank', None, 100, 'valid UPI ID'), ('mobile', None, '5123456789', 100, '10 digit'),
                                   ('mobile', None, '91234', 100, '10 digit'), ('upi_id', 'a@ok', None, 0, 'Enter an amount'), ('upi_id', 'a@ok', None, -5, 'Enter an amount'), ('cash', 'a@ok', None, 100, 'how to pay')]:
        expect_err(w, e, 'm0', 'pay_start_attempt', str(_uuid.uuid4()), meth, 'X', upi, mob, amt, None, None, None, None, None)
    a = pay(w, 'm0', meth='mobile', mob='9876543210'); assert w.sql('select payee_upi, payee_mobile from pay_transactions where attempt_id=%s', a)[0] == (None, '9876543210')
    expect_err(w, 'Paid, Failed', 'm0', 'pay_record_result', a, 'verified', None)
@sc('pay never touches the pool, works while suspended; failed and deleted are not counted')
def _(w):
    w.setup(1, 10**6); n = w.one('select count(*) from ledger_entries'); w.call('owner', 'set_status', w.users['m0'][0], 'suspended')
    a = pay(w, 'm0', 10000); b = pay(w, 'm0', 20000); c = pay(w, 'm0', 40000)
    w.call('m0', 'pay_record_result', a, 'paid', None); w.call('m0', 'pay_record_result', b, 'failed', None); w.call('m0', 'pay_record_result', c, 'paid', None); w.call('m0', 'pay_delete', c)
    assert w.one('select pool_bal()') == 10**6 and w.one('select count(*) from ledger_entries') == n
    d = w.call('m0', 'member_dashboard'); assert d['pay']['month_spent'] == 10000 and d['pay']['pending'] == 0, d['pay']
    assert w.one('select deleted_at is not null from pay_transactions where attempt_id=%s', c)
@sc('pay: a payment saved offline keeps its time (clamped to the last 30 days, never the future)')
def _(w):
    w.setup(1)
    a = pay(w, 'm0', at=w.one("select now()-interval '2 days'")); b = pay(w, 'm0', at=w.one("select now()+interval '2 days'")); c = pay(w, 'm0', at=w.one("select now()-interval '90 days'"))
    assert w.one("select created_at between now()-interval '2 days 1 minute' and now()-interval '1 day 23 hours' from pay_transactions where attempt_id=%s", a)
    assert w.one('select created_at<=now() from pay_transactions where attempt_id=%s', b)
    assert w.one("select created_at>=now()-interval '30 days 1 minute' from pay_transactions where attempt_id=%s", c)
@sc("dashboard: one call with the member's own loan, fund, limit and Pay figures")
def _(w):
    w.setup(2, 10**7); fund_on(w); lid = w.full_loan('m0', 100000); w.repay('m0', lid, 30000); fund(w, 'm0', 3650000, 6)
    a = pay(w, 'm0', 12300); w.call('m0', 'pay_record_result', a, 'paid', None); w.call('m0', 'pay_set_category', a, 'Grocery', None)
    b = pay(w, 'm1', 99900); w.call('m1', 'pay_record_result', b, 'paid', None)
    d = w.call('m0', 'member_dashboard')
    assert d['limit'] == 100000 and d['loan']['owed'] == 70000 and d['loan']['status'] == 'active' and d['loans_taken'] == 1
    assert d['fund']['enabled'] and d['fund']['invested'] == 3650000 and d['fund']['active'] == 1
    assert d['pay']['month_spent'] == 12300 and d['pay']['top_category'] == 'Grocery' and len(d['pay']['last']) == 1
    w.days = 3; w.daily(); assert w.call('m0', 'member_dashboard')['fund']['interest_earned'] == 3600
@sc('dashboard and Pay need a signed-in member')
def _(w):
    w.setup(1); expect_err(w, 'permission denied', None, 'member_dashboard'); expect_err(w, 'permission denied', None, 'pay_delete', str(_uuid.uuid4()))
    w.user('stranger'); expect_err(w, 'Join first', 'stranger', 'member_dashboard'); expect_err(w, 'Join first', 'stranger', 'pay_start_attempt', str(_uuid.uuid4()), 'upi_id', 'X', 'a@ok', None, 100, None, None, None, None, None)
    for fn in ['_pay_me']:
        try: w.call('m0', fn); raise AssertionError(fn + ' callable')
        except Err: pass

# -------- randomized whole-system runs; fill up to 100 simulations
def fuzz(seed):
    def f(w):
        rnd = random.Random(seed); nm = rnd.randint(2, 8); w.setup(nm, rnd.choice([0, 50000, 300000, 10**6, 10**7])); fund_on(w)
        log = []
        for step in range(rnd.randint(60, 200)):
            who = f'm{rnd.randrange(nm)}'; uid = w.users[who][0]
            live = w.sql("select id,status from loans where member_id=%s and status not in('closed','rejected','cancelled','expired')", uid)
            acts = ['req', 'day', 'cash', 'limit', 'status'] + ['own'] * 3 + ['fund'] * 2
            a = rnd.choice(acts)
            try:
                if a == 'req' and not live: w.call(who, 'request_loan', rnd.choice([50000, 50001, 75000, 99999, 100000, rnd.randint(40000, 400000)]))
                elif a == 'day': w.days += rnd.choice([1, 1, 1, 3, 7]); w.daily()
                elif a == 'cash': w.call('owner', 'owner_cash', rnd.choice(['topup', 'withdrawal', 'revenue_to_pool']), rnd.randint(1, 300000))
                elif a == 'limit': w.call('owner', 'set_limit', uid, rnd.choice([50000, 100000, 300000]))
                elif a == 'status': w.call('owner', 'set_status', uid, rnd.choice(['active'] * 4 + ['suspended', 'blocked']))
                elif a == 'fund':
                    b = w.sql("select id,status,balance from funds where member_id=%s and status in('awaiting_payment','awaiting_confirmation','active') order by id desc limit 1", uid)
                    due = w.sql("select id from fund_payouts where status='due' order by id limit 1")
                    if due and rnd.random() < .5: w.call('owner', 'mark_fund_payout_paid', due[0][0], 'B')
                    elif not b or (b[0][1] == 'active' and rnd.random() < .3): fund(w, who, rnd.choice([10000, 25000, 100000, rnd.randint(10000, 500000)]), rnd.choice([3, 6, 9, 12]), False)
                    elif b[0][1] == 'awaiting_payment': w.call(who, rnd.choice(['submit_fund_payment'] * 4 + ['cancel_fund']), *( [b[0][0], UTR()] if rnd.random() < .8 else [b[0][0]] ))
                    elif b[0][1] == 'awaiting_confirmation': w.call('owner', rnd.choice(['confirm_fund_payment'] * 4 + ['reject_fund_payment']), b[0][0])
                    else: w.call(who, 'withdraw_fund', b[0][0], rnd.choice([b[0][2], 10000, max(10000, b[0][2] // 2), rnd.randint(1, b[0][2])]))
                elif a == 'own' and live:
                    lid, st = live[0]
                    if st == 'pending_owner_approval': w.call('owner', rnd.choice(['approve_loan', 'approve_loan', 'reject_loan']), lid)
                    elif st == 'queued': w.call(rnd.choice([who, 'owner']), rnd.choice(['cancel_loan', 'queue_move']) if rnd.random() < .3 else 'run_queue', *([lid] if rnd.random() < .3 else []))
                    elif st == 'awaiting_signature': w.sign(who, lid)
                    elif st == 'awaiting_payout': w.call('owner', 'mark_paid', lid, f'U{lid}')
                    else:
                        pend = w.sql("select id from repayments where loan_id=%s and status='pending'", lid)
                        if pend: w.call('owner', rnd.choice(['confirm_repayment'] * 4 + ['reject_repayment']), pend[0][0])
                        else:
                            o = w.outp(lid)
                            if o > 0: w.call(who, 'submit_repayment', lid, rnd.choice([o, o, max(1, o // 2), rnd.randint(1, o)]), UTR())
                            elif w.latedue(lid) > 0: w.call(who, 'submit_repayment', lid, 0, UTR())
            except Err as e: log.append(str(e))
            except psycopg2.Error as e: raise
        bad = w.invariants()
        assert not bad, '; '.join(bad)
    return f
seeds = list(range(1000, 1014))  # 14 random whole-system runs (loans + funds)
for sd in seeds: SC.append((f'random full-system run seed={sd}', fuzz(sd)))

if __name__ == '__main__':
    a = admin(); a.cursor().execute('drop database if exists simbase'); a.close()
    import subprocess; subprocess.run([os.path.join(os.path.dirname(os.path.abspath(__file__)), 'load.sh'), 'simbase'], check=True, capture_output=True)
    res = []
    for i, (name, f) in enumerate(SC, 1):
        db = f'sim{i}'; a = admin(); cur = a.cursor(); cur.execute(f'drop database if exists {db}'); cur.execute(f'create database {db} template simbase'); a.close()
        w = World(db)
        try:
            f(w); bad = w.invariants(); st = 'PASS' if not bad else 'FAIL'; why = '; '.join(bad)
        except AssertionError as e: st, why = 'FAIL', str(e)
        except Exception as e: st, why = 'ERROR', f'{type(e).__name__}: {e}'.split('\n')[0]
        w.close(); a = admin(); a.cursor().execute(f'drop database {db} with (force)'); a.close()
        res.append((i, name, st, why)); print(f'{i:3d} {st:5s} {name}' + (f'\n      -> {why}' if why else ''), flush=True)
    json.dump(res, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results.json'), 'w'), indent=1)
    print('\nTOTAL', len(res), 'PASS', sum(r[2] == 'PASS' for r in res), 'FAIL', sum(r[2] == 'FAIL' for r in res), 'ERROR', sum(r[2] == 'ERROR' for r in res))
