"""Turns tests/lifetime_results.json into tests/lifetime_report.md (run after tests/lifetime.sh)."""
import json, os, collections
H = os.path.dirname(os.path.abspath(__file__))
d = json.load(open(os.path.join(H, 'lifetime_results.json')))
def R(p):                                   # Indian grouping: 1,00,50,912
    n = str(round(p / 100)); h, t = n[:-3], n[-3:]
    while len(h) > 2: t = h[-2:] + ',' + t; h = h[:-2]
    return '₹' + (h + ',' + t if h else t)
Y = d['years_data']
tot = collections.Counter()
for v in Y.values(): tot.update({k: x for k, x in v.items() if isinstance(x, int) and not k.endswith('_end')})
# from the mutation runs: YEARS=2 SABOTAGE="<sql>" tests/lifetime.sh
MUT = [('Late fee rate 0.41% a day instead of 0.40%', 'Yes: 5 failed checks ("late fee owed on loan #38: database ₹125.86, expected ₹122.80")'),
       ('Amount owed also subtracts repayments still waiting for confirmation', 'Yes: the run stopped on the first such repayment'),
       ('Limit grows ₹1,500 per on-time loan instead of ₹1,000', 'Yes: "limit after closing a loan: database ₹2,500, expected ₹2,000"'),
       ('Privacy switched off on Pay records', 'Yes: 24 failed checks ("owner cannot see Asha\'s Pay records: database 6, expected 0")'),
       ('Fund interest rounded down instead of to the nearest paisa', 'Yes: 15,195 failed checks (payout ₹0.34 instead of ₹0.35)')]
OBS = ['**The Dashboard slows as history grows.** `member_dashboard` averaged 14 ms in 2027–31 and 101 ms in 2047–51. To show "interest earned" it adds up every daily interest row of every fund the member ever had (240,276 rows after 25 years). It is still fast enough, but with many heavy members it would keep growing. The fix is small: keep a running interest total on each fund, so the Dashboard reads a few numbers instead of every day ever. Every other function stayed flat (about 2–8 ms), and so did the nightly job.',
       '**The loan limit has no maximum.** It grows ₹1,000 with every on-time loan, so Asha went from ₹1,000 to ' + R(d['final']['limit']) + ' in 25 years. With one member, the only cap is the whole pool, and the pool grew large from her own Fund deposits and the fees. If you want a ceiling per member (for example ₹50,000), it would need a new "maximum limit" rule.',
       '**The processing fee is the main cost of borrowing.** Asha paid ' + R(tot['loan_fee']) + ' in processing fees on ' + R(tot['loan_amount']) + ' borrowed, against ' + R(tot['fund_interest_paid']) + ' of Fund interest earned. The fee is 5% per loan (3% from 2046), and loans here lasted about 2 weeks, so the yearly cost is high. That is how the rules are set, not a bug, but it is worth knowing.',
       '**Notifications and the audit log are never cleaned up**: 42,049 notifications and 15,531 audit rows for one member over 25 years. That is harmless at this size; a yearly clean-up of old read notifications would keep it small.',
       'The owner needed only the opening ₹20,000 top-up. After that, Asha\'s Fund deposits and the fees moved to the pool covered every loan and payout, so the "pool short" paths did not occur in this run. They are covered by the 127-scenario test (`tests/sim.py`).']
LIMITS = ['**Real UPI money.** Pay saves what you tap; it cannot see your bank. "Paid" or "Failed" is what the member reports (the app has no bank verification). The jump to the UPI app and the pre-filled amount happen on the phone, not in the database.',
          '**Screens.** This run tests the database, rules and money. The screens are covered by the separate UI test (`tests/ui.js`, 76 checks on 4 screen sizes).',
          '**One member.** Many members competing for the same pool is covered by the 14 random multi-member runs and the race tests in `tests/sim.py`.',
          '**Owner timing.** The owner confirmed every payment the same day and paid Fund money every Sunday. A slow owner (payments waiting days) is covered only by the shorter scenarios.']
ck = d['checks']; failed = ck.get('failed', 0)
o = []; w = o.append
w('# EMerger: 25-year lifetime simulation report\n')
verdict = 'PASS' if not failed and not d['crash'] else 'FAIL'
w(f"**Result: {verdict}.** One member used Loans, Pay and Save for {d['years']} years (2027–{2026 + d['years']}), with 100 transactions in each area every year: "
  f"{tot['loan_txn'] + tot['save_txn'] + tot['pay_txn']:,} transactions in all. "
  f"The run made {ck['total']:,} checks; {failed} failed{' and it crashed' if d['crash'] else ''}. Run time: {d['seconds']//60} min {d['seconds']%60} s. Random seed: {d['seed']}.\n")
w('## How it was tested\n')
w('- **Real database, real calendar.** The actual Supabase SQL (schema plus every migration) ran on Postgres 16. A fake clock (libfaketime) set the date before every step, so the database really lived from 1 Jan 2027 to 31 Dec ' + str(2026 + d['years']) + '. Due dates, overdue, late fees, month-end interest, maturity and Pay months all happened on real dates.')
w('- **Nightly job every night.** The midnight job (`daily_job`, run by pg_cron in production) ran once for every simulated day: ' + f"{sum(v[0] for k, v in d['timing'].items() if k.startswith('daily_job|')):,} nights.")
w('- **One test member, "Asha", and the owner.** Asha joined with an invite code. The owner approved loans, paid out, confirmed her UPI payments, paid her Fund interest every week and topped up the pool when it ran short.')
w('- **Checked against an independent model.** Every result was compared with a separate calculation in the test, not with the database\'s own totals. The model covers pool and revenue to the paisa, limit growth, late fees day by day, Fund interest to 6 decimals per day, and Pay totals per month.')
w('- **Monthly audit.** At every month end, all Dashboard figures were compared with the model, and the full ledger checks ran: the pool and revenue rebuilt from every loan, repayment and fund movement. Privacy was checked too: the owner must not see Asha\'s Pay records.')
w('- **Proof that the checks catch errors.** Five deliberate bugs were planted, one at a time, and a 2-year run was repeated for each. Every one was caught (table below).\n')
w('## Totals over 25 years\n')
w('| Area | What happened |\n|---|---|')
w(f"| **Loans** | {tot['loan_txn']:,} transactions: {tot['loan_payouts']:,} loans paid out ({R(tot['loan_amount'])}) and {tot['loan_repayments']:,} repayments confirmed ({R(tot['loan_repaid'])}). "
  f"{tot['loans_on_time']:,} of {tot['loans_closed']:,} loans closed on time. Processing fees {R(tot['loan_fee'])}; late fees paid {R(tot['late_fee_paid'])} over {tot['late_fee_days']} late days. "
  f"{tot['loan_repay_rejected']} repayments with a wrong UTR were rejected and sent again. {tot.get('loan_rejected_by_owner',0)} requests were rejected by the owner. "
  f"{tot.get('loan_queued_pool_short',0)} requests waited in the queue until the owner topped up. The limit was raised {tot['limit_raises']} times, from ₹1,000 to {R(d['final']['limit'])}. |")
w(f"| **Save (Fund)** | {tot['save_txn']:,} transactions: {tot['fund_invests']:,} investments ({R(tot['fund_invested'])}) and {tot['fund_withdrawals']:,} withdrawals ({R(tot['fund_withdrawn'])}, early-withdrawal fees {R(tot['fund_early_fee'])}). "
  f"{tot['fund_matured']} funds matured; {tot['fund_closed_early']} were closed early. Interest paid to Asha: {R(tot['fund_interest_paid'])}. "
  f"{tot.get('fund_utr_rejected',0)} payments with a wrong UTR were rejected and paid again; {tot['fund_abandoned']} unpaid investments expired after 7 days. |")
w(f"| **Pay** | {tot['pay_txn']:,} payments: {tot.get('pay_qr',0)} by QR, {tot.get('pay_upi_id',0)} by UPI ID, {tot.get('pay_mobile',0)} by mobile number. {tot['pay_paid']:,} paid ({R(tot['pay_spent'])}), "
  f"{tot.get('pay_failed',0)} failed, {tot.get('pay_app_refused',0)} refused by the UPI app, {tot.get('pay_unsure_then_paid',0)} marked \"Not sure\" and confirmed later, and {tot.get('pay_deleted',0)} deleted. "
  f"{tot.get('pay_duplicate_save',0)} attempts were saved twice and correctly kept once. |\n")
w('## Year by year\n')
w('| Year | Loan tx | Loans (on time) | Late fees | Limit at year end | Save tx | Invest / withdraw | Interest paid | Pay tx | Paid / failed | Spent |')
w('|---|---|---|---|---|---|---|---|---|---|---|')
for yr, v in Y.items():
    g = lambda k: v.get(k, 0)
    w(f"| {yr} | {g('loan_txn')} | {g('loan_payouts')} ({g('loans_on_time')}) | {R(g('late_fee_paid'))} | {R(g('limit_end'))} | {g('save_txn')} | {g('fund_invests')} / {g('fund_withdrawals')} | {R(g('fund_interest_paid'))} | {g('pay_txn')} | {g('pay_paid')} / {g('pay_failed') + g('pay_app_refused')} | {R(g('pay_spent'))} |")
w('\n## Special situations that were played out\n')
for e in d['events']: w(f'- {e}')
w('- Each default was checked: no new loan and no new Fund while suspended. Pay and Fund withdrawals kept working. Late fees stopped at exactly 30 days. The limit was not raised for the late loan.')
w('\n## Rules that were tried and correctly refused\n')
w('| Attempt | Times refused |\n|---|---|')
for k, v in sorted(d['refusals'].items()): w(f'| {k} | {v} |')
w('\n## Planted bugs: does the test notice? (2-year runs)\n')
w('| Deliberate bug | Caught? |\n|---|---|')
for b, r in MUT: w(f'| {b} | {r} |')
w('\n## Speed as the data grows\n')
w('Average and slowest time per call, in milliseconds, for each 5-year block. The local Postgres holds 25 years of one member\'s data.\n')
fns = ['daily_job', 'member_dashboard', 'request_loan', 'confirm_repayment', 'invest_fund', 'withdraw_fund', 'mark_fund_payout_paid', 'pay_start_attempt', 'pay_record_result']
blocks = sorted({k.split('|')[1] for k in d['timing']})
w('| Function | ' + ' | '.join(blocks) + ' |'); w('|---|' + '---|' * len(blocks))
for f in fns: w(f'| `{f}` | ' + ' | '.join(f"{d['timing'].get(f + '|' + b, [0, 0, 0])[1]} (max {d['timing'].get(f + '|' + b, [0, 0, 0])[2]})" for b in blocks) + ' |')
w('\n## Database size after 25 years\n')
w('| Table | Rows |\n|---|---|')
for t, n in d['final']['rows'].items(): w(f'| {t} | {n:,} |')
w('\n## Issues found\n')
if failed or d['crash']:
    for i in d['issues'][:50]: w(f'- {i}')
    if d['crash']: w('\n```\n' + d['crash'] + '\n```')
else:
    w('**No errors.** Every check passed for all 25 years: no money lost or created, no wrong fee, interest, limit or Dashboard figure, and no privacy leak.\n')
w('## Observations (not errors)\n')
for x in OBS: w(f'- {x}')
w('\n## What this run does not cover\n')
for x in LIMITS: w(f'- {x}')
w('\n---\nReproduce: `tests/lifetime.sh` (needs Postgres 16, `apt-get install faketime`, `pip install psycopg2-binary`), then `python3 tests/lifetime_report.py`. `YEARS=2` gives a quick run; `SEED=` gives another random life.')
open(os.path.join(H, 'lifetime_report.md'), 'w').write('\n'.join(o) + '\n'); print('\n'.join(o))
