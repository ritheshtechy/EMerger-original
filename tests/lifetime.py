"""25-year lifetime simulation: one member ("Asha") uses EMerger for 25 years against the real SQL.
Every year she makes exactly 100 Loan transactions, 100 Pay transactions and 100 Save (Fund) transactions.

The database clock really moves: Postgres runs under libfaketime, and this script sets the date before every step,
so now(), _today(), created_at, month-end interest and maturity all happen on real calendar dates (2027-2051).
pg_cron's nightly daily_job() is run once for every one of the ~9,100 days.

Every result is checked against an independent Python model of the money (pool, revenue, limit, late fees,
fund interest to 6 decimals, Pay totals), not only against the database's own sums.

Run:  tests/lifetime.sh   (starts the time-travel Postgres, loads the schema, runs this, writes tests/lifetime_report.md)
"""
import os, sys, json, time, uuid, random, hashlib, datetime as dt, collections, traceback
from decimal import Decimal, ROUND_HALF_UP
import psycopg2

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sim
sim.H.update(host=os.environ.get('PGHOST', '/var/tmp/pgft'), port=int(os.environ.get('PGPORT', 5555)))
from sim import World, Err, AGREEMENT, OWNER_EMAIL

CLOCK = os.environ.get('FAKETIME_FILE', '/var/tmp/pgft/clock')
YEARS = int(os.environ.get('YEARS', 25)); START = dt.date(2027, 1, 1); PER_YEAR = 100
SEED = int(os.environ.get('SEED', 2027)); rnd = random.Random(SEED)
BA = sim.BA; BAH = hashlib.sha256(BA.encode()).hexdigest()
IST = dt.timedelta(hours=5, minutes=30)
CATS = ['Food', 'Grocery', 'Travel', 'Bills', 'Shopping']

def set_clock(day, minute):            # minute of the day in IST
    t = dt.datetime.combine(day, dt.time()) + dt.timedelta(minutes=minute) - IST
    with open(CLOCK + '.tmp', 'w') as f: f.write('@' + t.strftime('%Y-%m-%d %H:%M:%S') + '\n')
    os.replace(CLOCK + '.tmp', CLOCK)

def r6(x): return x.quantize(Decimal('0.000001'), ROUND_HALF_UP)
def r0(x): return int(Decimal(x).quantize(Decimal(1), ROUND_HALF_UP))
def add_months(d, m):
    y, mo = divmod(d.month - 1 + m, 12); y += d.year; mo += 1
    import calendar; return dt.date(y, mo, min(d.day, calendar.monthrange(y, mo)[1]))

class Fail(Exception): pass

class Life:
    def __init__(s, w):
        s.w = w; s.day = START; s.minute = 9 * 60
        # ---- independent model
        s.pool = 0; s.rev = 0; s.limit = 100000; s.lim_hist = 0; s.loans_taken = 0; s.closed = 0; s.on_time = 0
        s.loan = None; s.funds = {}; s.pays = {}       # pays: aid -> dict
        s.fee_bps = 500; s.fund_rate = 1200; s.status = 'active'
        # ---- report data
        s.year = {}; s.checks = collections.Counter(); s.issues = []; s.timing = collections.defaultdict(list); s.events = []
        s.expected_refusals = collections.Counter()

    # ------------------------------------------------------------ plumbing
    def Y(s): return s.year.setdefault(s.day.year, collections.Counter())
    def tick(s, m=3): s.minute = min(s.minute + m, 23 * 60 + 50); set_clock(s.day, s.minute)
    def call(s, who, fn, *a):
        s.tick(); t0 = time.perf_counter()
        try: return s.w.call(who, fn, *a)
        finally: s.timing[(fn, (s.day.year - START.year) // 5)].append((time.perf_counter() - t0) * 1000)
    def refused(s, who, fn, part, *a):
        try: s.call(who, fn, *a)
        except Err as e:
            s.check(part.lower() in str(e).lower(), f'{fn} refused with the wrong message: {e} (expected "{part}")'); s.expected_refusals[fn + ': ' + part] += 1; return
        s.check(False, f'{fn}{a} should have been refused ("{part}") but went through')
    def check(s, ok, msg):
        s.checks['total'] += 1
        if not ok:
            s.checks['failed'] += 1
            if len(s.issues) < 200: s.issues.append(f'{s.day} {msg}')
        return ok
    def eq(s, got, exp, what): return s.check(got == exp, f'{what}: database {got!r}, expected {exp!r}')
    def one(s, q, *a): return s.w.one(q, *a)
    def free_pool(s):
        res = sum(l['principal'] for l in [s.loan] if l and l['st'] in ('awaiting_signature', 'awaiting_payout'))
        due = sum(p['gross'] for f in s.funds.values() for p in f['due'] if p['kind'] != 'interest')
        return s.pool - res - due

    # ------------------------------------------------------------ setup
    def setup(s):
        set_clock(s.day, 8 * 60)
        s.w.user('owner', OWNER_EMAIL); s.call('owner', 'claim_owner', 'Circle Owner', 'owner@okaxis', '9000000000')
        s.w.user('asha'); code = s.call('owner', 'create_invite'); s.call('asha', 'join_app', code, 'Asha Test', 'asha@okicici', '9876500000')
        s.call('owner', 'update_setting', 'funds_enabled', 1)
        s.topup(2000000, 'opening pool')

    def topup(s, amt, why):
        s.call('owner', 'owner_cash', 'topup', amt); s.pool += amt; s.Y()['owner_topups'] += 1; s.Y()['owner_topup_amt'] += amt
        s.after_cash()

    def after_cash(s):
        # run_queue may have moved a queued loan to awaiting_signature
        if s.loan and s.loan['st'] == 'queued' and s.free_pool() >= s.loan['principal']: s.loan['st'] = 'awaiting_signature'

    # ------------------------------------------------------------ daily job (pg_cron at 00:05 IST)
    def nightly(s):
        s.minute = 5; set_clock(s.day, 5); t0 = time.perf_counter(); s.w.daily(); s.timing[('daily_job', (s.day.year - START.year) // 5)].append((time.perf_counter() - t0) * 1000)
        t = s.day; s.minute = 9 * 60
        l = s.loan
        if l and l['st'] in ('active', 'overdue'):
            if l['st'] == 'active' and t > l['due']: l['st'] = 'overdue'
            if l['st'] == 'overdue' and l['op'] > 0:
                if t > l['due'] + dt.timedelta(days=37):
                    l['st'] = 'defaulted'; s.status = 'suspended'; s.events.append(f'{t}: loan #{l["id"]} defaulted, account suspended')
                elif t > l['due'] + dt.timedelta(days=7):
                    a = r0(Decimal(l['op']) * 40 / 10000)
                    if a > 0: l['late'] += a; s.Y()['late_fee_days'] += 1
        for f in s.funds.values():
            if f['st'] != 'active': continue
            last = min(t, f['mat']) - dt.timedelta(days=1); d = f['acc_to'] + dt.timedelta(days=1)
            while d <= last:
                if f['bal'] > 0: f['acc'][d] = r6(Decimal(f['bal']) * f['rate'] / 10000 / 365)
                d += dt.timedelta(days=1)
            if last > f['acc_to']: f['acc_to'] = last
            ms = t.replace(day=1)
            for per in sorted({d.strftime('%Y-%m') for d in f['acc'] if d < ms}):
                if per not in f['periods']:
                    upto = add_months(dt.date(int(per[:4]), int(per[5:]), 1), 1) - dt.timedelta(days=1)
                    s.interest_payout(f, per, upto)
            if f['mat'] <= t:
                s.interest_payout(f, 'final', f['mat'])
                if f['bal'] > 0: f['due'].append(dict(kind='maturity', gross=f['bal'], fee=0, net=f['bal']))
                s.Y()['fund_matured'] += 1; f['bal'] = 0; f['st'] = 'closed'; f['why'] = 'matured'

    def interest_payout(s, f, per, upto):
        a = r0(sum(v for d, v in f['acc'].items() if d <= upto)) - f['int_created']
        if a > 0 and per not in f['periods']:
            f['periods'].add(per); f['int_created'] += a; f['due'].append(dict(kind='interest', gross=a, fee=0, net=a))

    # ------------------------------------------------------------ LOANS
    def loan_plan(s, R, days_left):
        """Return a plan whose transaction count fits the remaining yearly quota R exactly at the end of the year."""
        if R <= 5: c = R
        else: c = min(rnd.choice([3, 4, 4, 5, 5, 6]), R - 2)
        bounce = 1 if (c >= 4 and rnd.random() < .12) else 0
        parts = c - 1 - bounce
        per_txn = max(days_left - 3, 1) / R; span = max(1, int(per_txn * c * rnd.uniform(.55, .95)))
        kind = 'ontime'
        if days_left > R * per_txn + 70 or (days_left > 75 and rnd.random() < .5):
            x = rnd.random(); kind = 'grace' if x < .06 else 'late' if x < .12 else 'ontime'
        if kind == 'ontime': span = min(span, 30)
        elif kind == 'grace': span = rnd.randint(31, 37)
        else: span = rnd.randint(40, 62)
        span = max(span, 1)
        offs = sorted(rnd.randint(1, span) for _ in range(parts - 1)) + [span]
        return dict(kind=kind, offs=offs, bounce=bounce, c=c)

    def start_loan(s, plan):
        y = s.Y(); lim = s.limit
        if rnd.random() < .04: s.refused('asha', 'request_loan', 'Above your limit', lim + rnd.randint(1, 50000))
        amt = max(50000, min(lim, int(lim * rnd.uniform(.25, 1.0)) // 100 * 100))
        lid = s.call('asha', 'request_loan', amt); st = s.w.status(lid)
        auto = amt * 100 <= lim * 50
        l = dict(id=lid, principal=amt, fee=r0(Decimal(amt) * s.fee_bps / 10000), op=amt, late=0, late_paid=0, plan=plan, st=None, start=s.day)
        s.eq(s.one('select disbursal_fee from loans where id=%s', lid), l['fee'], f'processing fee of loan #{lid}')
        if not auto:
            s.eq(st, 'pending_owner_approval', f'loan #{lid} above 50% of limit waits for owner')
            if rnd.random() < .05:       # owner says no; member asks again for less (not a money movement)
                s.call('owner', 'reject_loan', lid); y['loan_rejected_by_owner'] += 1; s.eq(s.w.status(lid), 'rejected', 'rejected loan'); return s.start_loan(plan)
            s.call('owner', 'approve_loan', lid); st = s.w.status(lid)
        s.loan = l
        exp = 'awaiting_signature' if s.free_pool() >= amt else 'queued'
        s.eq(st, exp, f'loan #{lid} status after approval'); l['st'] = st
        if st == 'queued':
            y['loan_queued_pool_short'] += 1; s.topup(amt - s.free_pool() + 100000, 'pool short for a loan')
            s.eq(s.w.status(lid), 'awaiting_signature', f'queued loan #{lid} after owner top-up')
        s.w.sign('asha', lid); s.tick(); s.eq(s.w.status(lid), 'awaiting_payout', 'signed loan'); l['st'] = 'awaiting_payout'
        s.call('owner', 'mark_paid', lid, f'UTRP{lid:08d}')
        s.pool -= amt; s.rev += l['fee']; s.loans_taken += 1; l['st'] = 'active'; l['due'] = s.day + dt.timedelta(days=30)
        s.eq(s.one('select due_date from loans where id=%s', lid), l['due'], 'due date (30 days)')
        y['loan_txn'] += 1; y['loan_payouts'] += 1; y['loan_amount'] += amt; y['loan_fee'] += l['fee']
        plan['dates'] = [s.day + dt.timedelta(days=o) for o in plan['offs']]

    def repay_today(s):
        l = s.loan; p = l['plan']; y = s.Y()
        while p['dates'] and p['dates'][0] <= s.day:
            p['dates'].pop(0); last = not p['dates']
            amt = l['op'] if last else max(1, min(l['op'] - 1, int(l['op'] / (len(p['dates']) + 1) * rnd.uniform(.6, 1.2))))
            if last and l['op'] == 0: amt = 0
            if p['bounce']:                         # first try with a wrong UTR: owner rejects, she sends again
                p['bounce'] = 0; s.call('asha', 'submit_repayment', l['id'], amt, sim.UTR()); y['loan_txn'] += 1; y['loan_repay_rejected'] += 1
                s.refused('asha', 'submit_repayment', 'already awaiting', l['id'], amt, 'x')
                s.call('owner', 'reject_repayment', s.w.last_rep(l['id']))
            late_due = l['late'] - l['late_paid']
            s.eq(s.one('select late_due(%s)', l['id']), late_due, f'late fee owed on loan #{l["id"]}')
            s.eq(s.one('select out_p(%s)', l['id']), l['op'], f'principal owed on loan #{l["id"]}')
            s.call('asha', 'submit_repayment', l['id'], amt, sim.UTR())
            s.call('owner', 'confirm_repayment', s.w.last_rep(l['id']))
            y['loan_txn'] += 1; y['loan_repayments'] += 1; y['loan_repaid'] += amt; y['late_fee_paid'] += late_due
            l['op'] -= amt; l['late_paid'] += late_due; s.pool += amt; s.rev += late_due
            if l['op'] == 0 and l['late'] == l['late_paid']:
                ontime = s.day <= l['due']; s.closed += 1; s.on_time += ontime; y['loans_closed'] += 1; y['loans_on_time'] += ontime
                s.eq(s.w.status(l['id']), 'closed', f'loan #{l["id"]} closed after full repayment')
                if ontime:
                    ceil = s.one('select ceiling_limit()'); nl = min(s.limit + 100000, max(ceil, s.limit))
                    if nl > s.limit: s.limit = nl; s.lim_hist += 1; y['limit_raises'] += 1
                    else: y['limit_capped_by_pool'] += 1
                s.eq(s.one("select current_limit from profiles where full_name='Asha Test'"), s.limit, 'limit after closing a loan')
                if s.status == 'suspended':
                    s.call('owner', 'set_status', s.w.users['asha'][0], 'active'); s.status = 'active'; s.events.append(f'{s.day}: defaulted loan #{l["id"]} paid in full, owner re-activated Asha')
                s.loan = None; return

    def loan_day(s):
        y = s.Y(); R = PER_YEAR - y['loan_txn']
        days_left = (dt.date(s.day.year, 12, 31) - s.day).days
        if s.loan: s.repay_today(); return
        if R <= 0 or s.status != 'active': return
        if s.day.year in DEFAULT_YEARS and not y['default_done'] and s.day.month >= 3 and R >= 2 and days_left > 110:
            y['default_done'] = 1; plan = dict(kind='default', offs=[69], bounce=0, c=2)
            s.start_loan(plan); s.events.append(f'{s.day}: loan #{s.loan["id"]} planned to be left unpaid (default test)'); return
        if days_left < 2 and R >= 1:
            s.check(False, f'loan quota of {PER_YEAR} not reached in {s.day.year}: {y["loan_txn"]}'); y['loan_txn'] = PER_YEAR; return
        need_gap = days_left / max(R, 1) > 4 and rnd.random() < .5
        if need_gap: return
        s.start_loan(s.loan_plan(R, days_left))

    def default_checks(s):
        # while defaulted: no new loan, no new fund, but Pay still works and she can still repay
        s.refused('asha', 'request_loan', 'suspended', 50000)
        s.refused('asha', 'invest_fund', 'suspended', 10000, 3, BA, BAH)
        s.eq(s.w.status(s.loan['id']), 'defaulted', 'defaulted loan status'); s.eq(s.one('select count(*) from late_fees where loan_id=%s', s.loan['id']), 30, 'late fee days on a defaulted loan (max 30)')

    # ------------------------------------------------------------ SAVE (Emerger Fund)
    def save_txn(s):
        y = s.Y(); act = [f for f in s.funds.values() if f['st'] == 'active' and f['bal'] >= 10000]
        if s.status != 'active':
            s.refused('asha', 'invest_fund', 'suspended', 10000, 3, BA, BAH); act = [f for f in act]   # withdrawals still allowed
            if not act: return False
        blocked = s.day <= s.abandon_until             # an unpaid investment blocks a new one for up to 7 days
        if blocked and not act: s.refused('asha', 'invest_fund', 'Finish paying', 10000, 3, BA, BAH); return False
        if act and (rnd.random() < .45 or s.status != 'active' or blocked):
            f = rnd.choice(act); b = f['bal']
            if rnd.random() < .3 or b < 20000: amt = b
            else:
                amt = rnd.randint(10000, b - 10000) // 100 * 100
            if rnd.random() < .03: s.refused('asha', 'withdraw_fund', 'between', f['id'], b + 100)
            s.call('asha', 'withdraw_fund', f['id'], amt); fee = r0(Decimal(amt) * f['fee_bps'] / 10000)
            # accrual up to yesterday already done by tonight's job, so model matches
            f['due'].append(dict(kind='withdrawal', gross=amt, fee=fee, net=amt - fee)); f['bal'] -= amt
            y['save_txn'] += 1; y['fund_withdrawals'] += 1; y['fund_withdrawn'] += amt; y['fund_early_fee'] += fee
            if f['bal'] == 0:
                s.interest_payout(f, 'final', s.day); f['st'] = 'closed'; f['why'] = 'withdrawn'; y['fund_closed_early'] += 1
            s.eq(s.one('select balance from funds where id=%s', f['id']), f['bal'], f'fund #{f["id"]} balance after withdrawal')
            return True
        amt = rnd.choice([10000, 50000, 100000, 250000, 500000, rnd.randint(10000, 2000000) // 100 * 100])
        months = rnd.choice([3, 6, 9, 12])
        if rnd.random() < .02: s.refused('asha', 'invest_fund', 'Minimum investment', 9900, months, BA, BAH)
        if rnd.random() < .02: s.refused('asha', 'invest_fund', '3, 6, 9 or 12', amt, 7, BA, BAH)
        t = s.call('asha', 'fund_agreement', amt, months); bid = s.call('asha', 'invest_fund', amt, months, t, hashlib.sha256(t.encode()).hexdigest())
        if rnd.random() < .05:                      # she sends a wrong UTR first; owner rejects; she sends the right one
            s.call('asha', 'submit_fund_payment', bid, sim.UTR()); s.call('owner', 'reject_fund_payment', bid); y['fund_utr_rejected'] += 1
        s.call('asha', 'submit_fund_payment', bid, sim.UTR()); s.call('owner', 'confirm_fund_payment', bid)
        f = dict(id=bid, bal=amt, principal=amt, start=s.day, mat=add_months(s.day, months), rate=s.fund_rate, fee_bps=100, st='active', acc={},
                 acc_to=s.day - dt.timedelta(days=1), periods=set(), int_created=0, int_paid=0, due=[], why=None)
        s.funds[bid] = f; s.pool += amt; s.after_cash()
        s.eq(s.one('select maturity_date from funds where id=%s', bid), f['mat'], f'fund #{bid} maturity date')
        s.eq(s.one('select rate_bps from funds where id=%s', bid), s.fund_rate, f'fund #{bid} rate')
        y['save_txn'] += 1; y['fund_invests'] += 1; y['fund_invested'] += amt
        return True

    def abandoned_fund(s):
        if s.status != 'active': return
        t = s.call('asha', 'fund_agreement', 10000, 3); bid = s.call('asha', 'invest_fund', 10000, 3, t, hashlib.sha256(t.encode()).hexdigest()); s.Y()['fund_abandoned'] += 1; s.abandon_until = s.day + dt.timedelta(days=7); s.abandoned += 1

    def owner_pays_fund_payouts(s):
        y = s.Y()
        for pid, fid, kind, gross, fee, net in s.w.sql("select id,fund_id,kind,gross,fee,net from fund_payouts where status='due' order by id"):
            f = s.funds[fid]; exp = next((p for p in f['due'] if p['kind'] == kind and p['gross'] == gross), None)
            if not s.check(exp is not None, f'unexpected {kind} payout {gross} on fund #{fid} (model: {f["due"]})'): continue
            s.eq((fee, net), (exp['fee'], exp['net']), f'{kind} payout fee/net on fund #{fid}')
            try: s.call('owner', 'mark_fund_payout_paid', pid, f'UTRF{pid:08d}')
            except Err as e:
                if 'Not enough' not in str(e): raise
                y['owner_topup_for_payout'] += 1; s.topup(gross + 100000, 'pool short for a fund payout'); s.call('owner', 'mark_fund_payout_paid', pid, f'UTRF{pid:08d}')
            f['due'].remove(exp)
            if kind == 'interest':
                fr = min(net, max(s.rev, 0)); s.rev -= fr; s.pool -= net - fr; f['int_paid'] += net; y['fund_interest_paid'] += net
            else: s.pool -= gross; s.rev += fee
        s.after_cash()

    # ------------------------------------------------------------ PAY
    def pay_txn(s):
        y = s.Y(); meth = rnd.choices(['qr', 'upi_id', 'mobile'], [50, 30, 20])[0]
        app = rnd.choice(['gpay', 'phonepe', 'paytm', 'bhim', 'any']); aid = str(uuid.uuid4())
        amt = rnd.choice([rnd.randint(1000, 30000), rnd.randint(1000, 30000), rnd.randint(20000, 300000), rnd.randint(100000, 1500000)])
        upi = rnd.choice(['tea.stall@okaxis', 'freshmart@ybl', 'metro.card@paytm', 'eb.bill@sbi', 'ravi.k@oksbi', 'q.store123@icici'])
        mob = rnd.choice(['9123456780', '8012345678', '7890123456']); mc = rnd.choice(['5411', '5812', '0000', None]) if meth == 'qr' else None
        cat = rnd.choice(CATS + (['Gym'] if s.day.year >= 2032 else []))
        offline = rnd.random() < .04
        at = None; when = s.day
        if offline: when = s.day - dt.timedelta(days=2); at = dt.datetime.combine(when, dt.time(12)) - IST
        if rnd.random() < .02: s.refused('asha', 'pay_start_attempt', 'valid UPI ID', str(uuid.uuid4()), 'upi_id', 'X', 'not-an-upi', None, 100, None, app, None, None, None)
        s.call('asha', 'pay_start_attempt', aid, meth, 'Payee', upi if meth != 'mobile' else None, mob if meth == 'mobile' else None, amt, 'note', app, 'TR1' if meth == 'qr' else None, mc,
               at.replace(tzinfo=dt.timezone.utc).isoformat() if at else None)
        s.eq(s.one("select status from pay_transactions where attempt_id=%s", aid), 'pending', 'Pay attempt saved before the UPI app opens')
        if rnd.random() < .01: s.call('asha', 'pay_start_attempt', aid, meth, 'Payee', upi if meth != 'mobile' else None, mob if meth == 'mobile' else None, amt, 'note', app, None, mc, None); y['pay_duplicate_save'] += 1
        out = rnd.choices(['paid', 'failed', 'unsure', 'refused', 'deleted'], [84, 6, 5, 3, 2])[0]
        p = dict(amt=amt, date=when, cat='Uncategorised', st='pending', deleted=False)
        s.pays[aid] = p; y['pay_txn'] += 1; y['pay_' + meth] += 1
        if out == 'unsure': y['pay_unsure_then_paid'] += 1; s.unsure.append(aid); return
        s.finish_pay(aid, out, cat)

    def finish_pay(s, aid, out, cat):
        y = s.Y(); p = s.pays[aid]
        st = 'paid' if out in ('paid', 'deleted', 'unsure') else 'failed'
        s.call('asha', 'pay_record_result', aid, st, '4' + aid.replace('-', '')[:11] if st == 'paid' else None); p['st'] = st
        if st == 'paid': s.call('asha', 'pay_set_category', aid, cat, None); p['cat'] = cat; y['pay_paid'] += 1; y['pay_spent'] += p['amt']
        else: y['pay_failed' if out == 'failed' else 'pay_app_refused'] += 1
        if out == 'deleted': s.call('asha', 'pay_delete', aid); p['deleted'] = True; y['pay_deleted'] += 1; y['pay_spent'] -= p['amt']; y['pay_paid'] -= 1

    # ------------------------------------------------------------ month-end and year-end checks
    def month_end(s):
        y = s.Y(); d = s.call('asha', 'member_dashboard'); ms = s.day.replace(day=1)
        s.eq(d['limit'], s.limit, 'dashboard limit'); s.eq(len(d['limit_history']), s.lim_hist, 'dashboard limit history')
        s.eq(d['loans_taken'], s.loans_taken, 'dashboard loans taken'); s.eq(d['loans_closed'], s.closed, 'dashboard loans closed'); s.eq(d['closed_on_time'], s.on_time, 'dashboard on-time loans')
        l = s.loan; owed = (l['op'] + l['late'] - l['late_paid']) if l and l['st'] in ('active', 'overdue', 'defaulted') else None
        s.eq(d['loan'] and d['loan']['owed'], owed, 'dashboard amount owed')
        act = [f for f in s.funds.values() if f['st'] == 'active']
        s.eq(d['fund']['invested'], sum(f['bal'] for f in act), 'dashboard fund invested'); s.eq(d['fund']['active'], len(act), 'dashboard active funds')
        s.eq(d['fund']['interest_earned'], r0(sum(v for f in s.funds.values() for v in f['acc'].values())), 'dashboard interest earned (6-decimal model)')
        s.eq(d['fund']['interest_paid'], sum(f['int_paid'] for f in s.funds.values()), 'dashboard interest paid')
        mp = [p for p in s.pays.values() if p['st'] == 'paid' and not p['deleted'] and p['date'] >= ms]
        s.eq(d['pay']['month_spent'], sum(p['amt'] for p in mp), 'dashboard Pay spent this month')
        if mp:
            by = collections.Counter();
            for p in mp: by[p['cat']] += p['amt']
            top = sorted(by.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]; s.eq(d['pay']['top_category'], top, 'dashboard top Pay category')
        s.eq(d['pay']['pending'], sum(1 for p in s.pays.values() if p['st'] == 'pending' and not p['deleted']), 'dashboard Pay pending')
        # interest payouts created so far match the model, fund by fund
        for f in s.funds.values():
            s.eq(s.one("select coalesce(sum(gross),0) from fund_payouts where fund_id=%s and kind='interest'", f['id']), f['int_created'], f'interest payouts created for fund #{f["id"]}')
            s.eq(s.one('select count(*) from fund_accruals where fund_id=%s', f['id']), len(f['acc']), f'interest days for fund #{f["id"]}')
            s.eq(s.one('select status from funds where id=%s', f['id']), f['st'], f'fund #{f["id"]} status')
        s.eq(s.one('select pool_bal()'), s.pool, 'pool balance vs model'); s.eq(s.one('select rev_bal()'), s.rev, 'revenue vs model')
        s.eq(s.one('select free_pool()'), s.free_pool(), 'free pool vs model')
        bad = s.w.invariants(); s.check(not bad, 'ledger invariants: ' + '; '.join(bad))
        s.eq(s.w.select('asha', 'pay_transactions'), len(s.pays), 'Asha sees all her Pay records')
        s.eq(s.w.select('owner', 'pay_transactions'), 0, 'owner cannot see Asha\'s Pay records')

    def year_end(s):
        y = s.Y()
        if s.rev > 0: s.call('owner', 'owner_cash', 'revenue_to_pool', s.rev); y['revenue_moved'] += s.rev; s.pool += s.rev; s.rev = 0
        y['limit_end'] = s.limit; y['pool_end'] = s.pool
        y['pay_cat_rows'] = s.one("select count(distinct category) from pay_transactions where extract(year from created_at at time zone 'Asia/Kolkata')=%s and status='paid' and deleted_at is null", s.day.year)
        s.eq(s.one("select coalesce(sum(amount),0) from pay_transactions where extract(year from created_at at time zone 'Asia/Kolkata')=%s and status='paid' and deleted_at is null", s.day.year),
             sum(p['amt'] for p in s.pays.values() if p['st'] == 'paid' and not p['deleted'] and p['date'].year == s.day.year), f'Pay total for {s.day.year}')
        for k in ('loan_txn', 'save_txn', 'pay_txn'): s.eq(y[k], PER_YEAR, f'{k} count in {s.day.year}')

    # ------------------------------------------------------------ the 25 years
    def run(s):
        s.setup(); s.unsure = []; s.abandon_until = dt.date.min; s.abandoned = 0
        end = dt.date(START.year + YEARS, 1, 1)
        while s.day < end:
            if s.day.month == 1 and s.day.day == 1:
                yr = s.day.year; ndays = (dt.date(yr + 1, 1, 1) - s.day).days
                s.pay_days = collections.Counter(rnd.randrange(ndays) for _ in range(PER_YEAR)); s.save_days = collections.Counter(rnd.randrange(ndays) for _ in range(PER_YEAR))
                s.save_carry = 0; s.abandon_day = rnd.randrange(30, 300)
                if yr == 2034: s.call('owner', 'update_setting', 'fund_rate_bps', 1000); s.fund_rate = 1000; s.events.append(f'{s.day}: owner changed the Fund rate to 10% (old funds keep 12%)')
                if yr == 2041: s.call('owner', 'update_setting', 'fund_rate_bps', 1200); s.fund_rate = 1200; s.events.append(f'{s.day}: owner changed the Fund rate back to 12%')
                if yr == 2046: s.call('owner', 'update_setting', 'fee_rate_bps', 300); s.fee_bps = 300; s.events.append(f'{s.day}: owner lowered the loan processing fee to 3%')
            s.nightly()
            doy = (s.day - dt.date(s.day.year, 1, 1)).days
            # resolve yesterday's "not sure" payments: she checks her bank app and marks them paid
            while s.unsure: s.finish_pay(s.unsure.pop(), 'unsure', rnd.choice(CATS))
            s.loan_day()
            if s.loan and s.loan['st'] == 'defaulted' and not s.loan.get('checked'): s.loan['checked'] = 1; s.default_checks()
            if s.loan and s.loan['st'] == 'defaulted' and s.loan['plan']['dates'] and s.loan['plan']['dates'][0] <= s.day: s.repay_today()
            for _ in range(s.pay_days[doy]): s.pay_txn()
            todo = s.save_days[doy] + s.save_carry; s.save_carry = 0
            for _ in range(todo):
                if not s.save_txn(): s.save_carry += 1
            if doy == s.abandon_day: s.abandoned_fund()
            if s.day.weekday() == 6: s.owner_pays_fund_payouts()
            nxt = s.day + dt.timedelta(days=1)
            if nxt.month != s.day.month:
                if s.unsure:
                    while s.unsure: s.finish_pay(s.unsure.pop(), 'unsure', rnd.choice(CATS))
                s.owner_pays_fund_payouts(); s.month_end()
            if nxt.year != s.day.year:
                # quota guard: if a loan from this year is still open it rolls into next year's count
                s.year_end(); print(f'{s.day.year}: loan {s.Y()["loan_txn"]} save {s.Y()["save_txn"]} pay {s.Y()["pay_txn"]}  limit Rs {s.limit/100:,.0f}  checks {s.checks["total"]} failed {s.checks["failed"]}', flush=True)
            s.day = nxt
        # the abandoned investments expired after 7 days
        s.eq(s.one("select count(*) from funds where status='expired'"), s.abandoned, 'unpaid investments expired')

DEFAULT_YEARS = {2032, 2039, 2046}

def main():
    a = sim.admin(); a.cursor().execute('drop database if exists life with (force)'); a.close()
    import subprocess; subprocess.run([os.path.join(os.path.dirname(os.path.abspath(__file__)), 'load.sh'), 'life'], check=True, env=dict(os.environ, PGHOST=sim.H['host'], PGPORT=str(sim.H['port'])))
    w = World('life'); L = Life(w)
    if os.environ.get('SABOTAGE'): w.sql(os.environ['SABOTAGE'])
    t0 = time.time(); crash = None   # SABOTAGE = mutation test: a deliberately broken rule must be caught
    try: L.run()
    except Exception as e: crash = traceback.format_exc(); print(crash)
    secs = time.time() - t0
    out = dict(seed=SEED, years=YEARS, seconds=round(secs), crash=crash, checks=dict(L.checks), issues=L.issues, events=L.events,
               refusals=dict(L.expected_refusals), years_data={k: dict(v) for k, v in sorted(L.year.items())},
               timing={f'{fn}|{b*5+START.year}-{b*5+START.year+4}': [len(v), round(sum(v)/len(v), 2), round(max(v), 1)] for (fn, b), v in sorted(L.timing.items())},
               final=dict(limit=L.limit, pool=L.pool, rev=L.rev, loans_taken=L.loans_taken, loans_closed=L.closed, on_time=L.on_time,
                          funds=len(L.funds), pays=len(L.pays),
                          rows={t: w.one(f'select count(*) from {t}') for t in ['loans', 'repayments', 'late_fees', 'funds', 'fund_accruals', 'fund_payouts', 'pay_transactions', 'ledger_entries', 'notifications', 'audit_log', 'limit_history']}))
    json.dump(out, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lifetime_results.json'), 'w'), indent=1, default=str)
    print('checks', L.checks, 'seconds', round(secs)); w.close()

if __name__ == '__main__': main()
