# EMerger: 25-year lifetime simulation report

**Result: PASS.** One member used Loans, Pay and Save for 25 years (2027–2051), with 100 transactions in each area every year: 7,500 transactions in all. The run made 667,576 checks; 0 failed. Run time: 9 min 26 s. Random seed: 2027.

## How it was tested

- **Real database, real calendar.** The actual Supabase SQL (schema plus every migration) ran on Postgres 16. A fake clock (libfaketime) set the date before every step, so the database really lived from 1 Jan 2027 to 31 Dec 2051. Due dates, overdue, late fees, month-end interest, maturity and Pay months all happened on real dates.
- **Nightly job every night.** The midnight job (`daily_job`, run by pg_cron in production) ran once for every simulated day: 9,131 nights.
- **One test member, "Asha", and the owner.** Asha joined with an invite code. The owner approved loans, paid out, confirmed her UPI payments, paid her Fund interest every week and topped up the pool when it ran short.
- **Checked against an independent model.** Every result was compared with a separate calculation in the test, not with the database's own totals. The model covers pool and revenue to the paisa, limit growth, late fees day by day, Fund interest to 6 decimals per day, and Pay totals per month.
- **Monthly audit.** At every month end, all Dashboard figures were compared with the model, and the full ledger checks ran: the pool and revenue rebuilt from every loan, repayment and fund movement. Privacy was checked too: the owner must not see Asha's Pay records.
- **Proof that the checks catch errors.** Five deliberate bugs were planted, one at a time, and a 2-year run was repeated for each. Every one was caught (table below).

## Totals over 25 years

| Area | What happened |
|---|---|
| **Loans** | 2,500 transactions: 571 loans paid out (₹10,05,50,912) and 1,869 repayments confirmed (₹10,05,50,912). 551 of 571 loans closed on time. Processing fees ₹41,32,759; late fees paid ₹82,275 over 168 late days. 60 repayments with a wrong UTR were rejected and sent again. 21 requests were rejected by the owner. 0 requests waited in the queue until the owner topped up. The limit was raised 551 times, from ₹1,000 to ₹5,52,000. |
| **Save (Fund)** | 2,500 transactions: 1,353 investments (₹43,85,582) and 1,147 withdrawals (₹21,39,589, early-withdrawal fees ₹21,396). 860 funds matured; 475 were closed early. Interest paid to Asha: ₹2,19,849. 65 payments with a wrong UTR were rejected and paid again; 25 unpaid investments expired after 7 days. |
| **Pay** | 2,500 payments: 1228 by QR, 761 by UPI ID, 511 by mobile number. 2,223 paid (₹52,18,435), 150 failed, 89 refused by the UPI app, 132 marked "Not sure" and confirmed later, and 38 deleted. 20 attempts were saved twice and correctly kept once. |

## Year by year

| Year | Loan tx | Loans (on time) | Late fees | Limit at year end | Save tx | Invest / withdraw | Interest paid | Pay tx | Paid / failed | Spent |
|---|---|---|---|---|---|---|---|---|---|---|
| 2027 | 100 | 22 (21) | ₹0 | ₹22,000 | 100 | 62 / 38 | ₹8,463 | 100 | 92 / 8 | ₹1,94,669 |
| 2028 | 100 | 21 (20) | ₹586 | ₹42,000 | 100 | 52 / 48 | ₹15,361 | 100 | 90 / 9 | ₹2,26,728 |
| 2029 | 100 | 23 (23) | ₹0 | ₹65,000 | 100 | 59 / 41 | ₹11,027 | 100 | 87 / 12 | ₹2,45,801 |
| 2030 | 100 | 24 (23) | ₹0 | ₹88,000 | 100 | 57 / 43 | ₹11,419 | 100 | 82 / 15 | ₹1,47,430 |
| 2031 | 100 | 23 (21) | ₹2,441 | ₹1,09,000 | 100 | 57 / 43 | ₹8,679 | 100 | 93 / 6 | ₹2,21,107 |
| 2032 | 100 | 22 (21) | ₹12,210 | ₹1,30,000 | 100 | 57 / 43 | ₹9,113 | 100 | 90 / 7 | ₹2,46,794 |
| 2033 | 100 | 23 (23) | ₹0 | ₹1,53,000 | 100 | 52 / 48 | ₹9,726 | 100 | 90 / 9 | ₹2,22,062 |
| 2034 | 100 | 23 (22) | ₹0 | ₹1,75,000 | 100 | 51 / 49 | ₹5,874 | 100 | 90 / 8 | ₹1,76,506 |
| 2035 | 100 | 23 (23) | ₹0 | ₹1,98,000 | 100 | 52 / 48 | ₹9,901 | 100 | 94 / 2 | ₹1,77,761 |
| 2036 | 100 | 23 (22) | ₹0 | ₹2,20,000 | 100 | 53 / 47 | ₹4,551 | 100 | 92 / 8 | ₹2,60,829 |
| 2037 | 100 | 22 (22) | ₹0 | ₹2,42,000 | 100 | 64 / 36 | ₹9,140 | 100 | 88 / 12 | ₹2,31,427 |
| 2038 | 100 | 24 (24) | ₹0 | ₹2,66,000 | 100 | 55 / 45 | ₹9,227 | 100 | 90 / 9 | ₹1,95,849 |
| 2039 | 100 | 24 (23) | ₹13,123 | ₹2,89,000 | 100 | 54 / 46 | ₹5,908 | 100 | 85 / 14 | ₹2,15,953 |
| 2040 | 100 | 23 (22) | ₹1,476 | ₹3,11,000 | 100 | 48 / 52 | ₹6,964 | 100 | 91 / 7 | ₹2,50,167 |
| 2041 | 100 | 21 (19) | ₹11,520 | ₹3,30,000 | 100 | 57 / 43 | ₹8,417 | 100 | 86 / 13 | ₹1,94,722 |
| 2042 | 100 | 24 (24) | ₹0 | ₹3,54,000 | 100 | 65 / 35 | ₹10,545 | 100 | 93 / 5 | ₹3,08,280 |
| 2043 | 100 | 24 (21) | ₹0 | ₹3,75,000 | 100 | 45 / 55 | ₹11,463 | 100 | 84 / 13 | ₹1,72,204 |
| 2044 | 100 | 22 (21) | ₹4,335 | ₹3,96,000 | 100 | 54 / 46 | ₹8,669 | 100 | 88 / 11 | ₹1,67,382 |
| 2045 | 100 | 22 (22) | ₹0 | ₹4,18,000 | 100 | 55 / 45 | ₹9,332 | 100 | 92 / 7 | ₹2,25,016 |
| 2046 | 100 | 23 (22) | ₹36,584 | ₹4,40,000 | 100 | 57 / 43 | ₹9,222 | 100 | 89 / 9 | ₹1,86,633 |
| 2047 | 100 | 23 (22) | ₹0 | ₹4,62,000 | 100 | 55 / 45 | ₹8,837 | 100 | 87 / 13 | ₹1,32,071 |
| 2048 | 100 | 23 (23) | ₹0 | ₹4,85,000 | 100 | 49 / 51 | ₹10,451 | 100 | 91 / 9 | ₹1,96,982 |
| 2049 | 100 | 23 (22) | ₹0 | ₹5,07,000 | 100 | 47 / 53 | ₹3,537 | 100 | 89 / 7 | ₹2,19,872 |
| 2050 | 100 | 23 (22) | ₹0 | ₹5,29,000 | 100 | 47 / 53 | ₹7,422 | 100 | 88 / 11 | ₹2,19,231 |
| 2051 | 100 | 23 (23) | ₹0 | ₹5,52,000 | 100 | 49 / 51 | ₹6,602 | 100 | 82 / 15 | ₹1,82,959 |

## Special situations that were played out

- 2032-03-10: loan #119 planned to be left unpaid (default test)
- 2032-05-17: loan #119 defaulted, account suspended
- 2032-05-18: defaulted loan #119 paid in full, owner re-activated Asha
- 2034-01-01: owner changed the Fund rate to 10% (old funds keep 12%)
- 2039-03-06: loan #288 planned to be left unpaid (default test)
- 2039-05-13: loan #288 defaulted, account suspended
- 2039-05-14: defaulted loan #288 paid in full, owner re-activated Asha
- 2041-01-01: owner changed the Fund rate back to 12%
- 2046-01-01: owner lowered the loan processing fee to 3%
- 2046-03-04: loan #452 planned to be left unpaid (default test)
- 2046-05-11: loan #452 defaulted, account suspended
- 2046-05-12: defaulted loan #452 paid in full, owner re-activated Asha
- Each default was checked: no new loan and no new Fund while suspended. Pay and Fund withdrawals kept working. Late fees stopped at exactly 30 days. The limit was not raised for the late loan.

## Rules that were tried and correctly refused

| Attempt | Times refused |
|---|---|
| invest_fund: 3, 6, 9 or 12 | 23 |
| invest_fund: Minimum investment | 28 |
| invest_fund: suspended | 4 |
| pay_start_attempt: valid UPI ID | 61 |
| request_loan: Above your limit | 25 |
| request_loan: suspended | 3 |
| submit_repayment: already awaiting | 60 |
| withdraw_fund: between | 41 |

## Planted bugs: does the test notice? (2-year runs)

| Deliberate bug | Caught? |
|---|---|
| Late fee rate 0.41% a day instead of 0.40% | Yes: 5 failed checks ("late fee owed on loan #38: database ₹125.86, expected ₹122.80") |
| Amount owed also subtracts repayments still waiting for confirmation | Yes: the run stopped on the first such repayment |
| Limit grows ₹1,500 per on-time loan instead of ₹1,000 | Yes: "limit after closing a loan: database ₹2,500, expected ₹2,000" |
| Privacy switched off on Pay records | Yes: 24 failed checks ("owner cannot see Asha's Pay records: database 6, expected 0") |
| Fund interest rounded down instead of to the nearest paisa | Yes: 15,195 failed checks (payout ₹0.34 instead of ₹0.35) |

## Speed as the data grows

Average and slowest time per call, in milliseconds, for each 5-year block. The local Postgres holds 25 years of one member's data.

| Function | 2027-2031 | 2032-2036 | 2037-2041 | 2042-2046 | 2047-2051 |
|---|---|---|---|---|---|
| `daily_job` | 7.37 (max 36.1) | 7.63 (max 37.6) | 7.83 (max 28.4) | 7.81 (max 39.0) | 7.41 (max 27.4) |
| `member_dashboard` | 10.7 (max 27.7) | 27.2 (max 52.4) | 43.2 (max 67.3) | 61.31 (max 100.1) | 73.55 (max 148.0) |
| `request_loan` | 1.78 (max 3.4) | 2.06 (max 5.9) | 2.42 (max 7.7) | 2.7 (max 8.2) | 2.73 (max 10.4) |
| `confirm_repayment` | 2.23 (max 4.8) | 2.46 (max 6.4) | 2.56 (max 15.5) | 2.82 (max 6.9) | 3.15 (max 7.3) |
| `invest_fund` | 1.61 (max 4.6) | 1.71 (max 6.6) | 1.71 (max 4.5) | 1.84 (max 4.3) | 2.02 (max 5.2) |
| `withdraw_fund` | 1.94 (max 10.0) | 1.79 (max 4.1) | 1.79 (max 3.8) | 1.83 (max 7.5) | 1.99 (max 33.1) |
| `mark_fund_payout_paid` | 2.04 (max 7.3) | 2.91 (max 16.9) | 3.64 (max 9.1) | 4.51 (max 10.4) | 5.52 (max 13.6) |
| `pay_start_attempt` | 1.28 (max 6.5) | 1.19 (max 3.1) | 1.18 (max 5.8) | 1.21 (max 4.6) | 1.23 (max 3.6) |
| `pay_record_result` | 1.02 (max 6.6) | 0.99 (max 3.2) | 0.94 (max 3.5) | 0.95 (max 2.6) | 1.01 (max 13.0) |

## Database size after 25 years

| Table | Rows |
|---|---|
| loans | 592 |
| repayments | 1,929 |
| late_fees | 168 |
| funds | 1,378 |
| fund_accruals | 240,276 |
| fund_payouts | 11,173 |
| pay_transactions | 2,500 |
| ledger_entries | 16,762 |
| notifications | 42,049 |
| audit_log | 15,531 |
| limit_history | 551 |

## Issues found

**No errors.** Every check passed for all 25 years: no money lost or created, no wrong fee, interest, limit or Dashboard figure, and no privacy leak.

## Observations (not errors)

- **The Dashboard slows as history grows.** `member_dashboard` averaged 14 ms in 2027–31 and 101 ms in 2047–51. To show "interest earned" it adds up every daily interest row of every fund the member ever had (240,276 rows after 25 years). It is still fast enough, but with many heavy members it would keep growing. The fix is small: keep a running interest total on each fund, so the Dashboard reads a few numbers instead of every day ever. Every other function stayed flat (about 2–8 ms), and so did the nightly job.
- **The loan limit has no maximum.** It grows ₹1,000 with every on-time loan, so Asha went from ₹1,000 to ₹5,52,000 in 25 years. With one member, the only cap is the whole pool, and the pool grew large from her own Fund deposits and the fees. If you want a ceiling per member (for example ₹50,000), it would need a new "maximum limit" rule.
- **The processing fee is the main cost of borrowing.** Asha paid ₹41,32,759 in processing fees on ₹10,05,50,912 borrowed, against ₹2,19,849 of Fund interest earned. The fee is 5% per loan (3% from 2046), and loans here lasted about 2 weeks, so the yearly cost is high. That is how the rules are set, not a bug, but it is worth knowing.
- **Notifications and the audit log are never cleaned up**: 42,049 notifications and 15,531 audit rows for one member over 25 years. That is harmless at this size; a yearly clean-up of old read notifications would keep it small.
- The owner needed only the opening ₹20,000 top-up. After that, Asha's Fund deposits and the fees moved to the pool covered every loan and payout, so the "pool short" paths did not occur in this run. They are covered by the 127-scenario test (`tests/sim.py`).

## What this run does not cover

- **Real UPI money.** Pay saves what you tap; it cannot see your bank. "Paid" or "Failed" is what the member reports (the app has no bank verification). The jump to the UPI app and the pre-filled amount happen on the phone, not in the database.
- **Screens.** This run tests the database, rules and money. The screens are covered by the separate UI test (`tests/ui.js`, 76 checks on 4 screen sizes).
- **One member.** Many members competing for the same pool is covered by the 14 random multi-member runs and the race tests in `tests/sim.py`.
- **Owner timing.** The owner confirmed every payment the same day and paid Fund money every Sunday. A slow owner (payments waiting days) is covered only by the shorter scenarios.

---
Reproduce: `tests/lifetime.sh` (needs Postgres 16, `apt-get install faketime`, `pip install psycopg2-binary`), then `python3 tests/lifetime_report.py`. `YEARS=2` gives a quick run; `SEED=` gives another random life.
