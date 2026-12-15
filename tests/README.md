# Simulation tests

`sim.py` runs 132 simulations (118 scenarios, including Emerger Fund, Pay and the Dashboard, plus 14 random whole-system runs) against the real SQL (`supabase/schema_v1.sql` + all migrations, including
`migration_fixes_v2.sql`) on a local Postgres 16, with a small stand-in for Supabase auth (`shim.sql`).
88 are targeted scenarios (sign-up, permissions, fees, queue, late fees, default, races, etc.), 12 are
random full-system runs; after each, the pool/revenue ledger and loan balances are cross-checked.

```bash
pip install psycopg2-binary
python3 tests/sim.py          # needs a Postgres 16 server at $PGHOST:$PGPORT (default /var/tmp/pgsim:5544)
node tests/ui.js              # renders every screen with fake data in headless Chromium (needs playwright)
```

## 25-year lifetime simulation

`lifetime.sh` lets one member ("Asha") use Loans, Pay and Save for 25 years, with 100 transactions in each area every year.
Postgres runs with a fake clock (libfaketime), so the database really moves through 2027-2051, and the nightly job runs every night.
Each step is checked against an independent model of the money. The report is in `lifetime_report.md`.

```bash
apt-get install -y faketime && pip install psycopg2-binary
tests/lifetime.sh                 # about 10 minutes; YEARS=2 for a quick run, SEED=n for another random life
python3 tests/lifetime_report.py  # writes tests/lifetime_report.md
YEARS=2 SABOTAGE="update settings set value=41 where key='late_fee_rate_bps_per_day'" tests/lifetime.sh   # plant a bug: the run must fail
```
