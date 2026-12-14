# Simulation tests

`sim.py` runs 127 simulations (113 scenarios, including Emerger Fund, Pay and the Dashboard, plus 14 random whole-system runs) against the real SQL (`supabase/schema_v1.sql` + all migrations, including
`migration_fixes_v2.sql`) on a local Postgres 16, with a small stand-in for Supabase auth (`shim.sql`).
88 are targeted scenarios (sign-up, permissions, fees, queue, late fees, default, races, etc.), 12 are
random full-system runs; after each, the pool/revenue ledger and loan balances are cross-checked.

```bash
pip install psycopg2-binary
python3 tests/sim.py          # needs a Postgres 16 server at $PGHOST:$PGPORT (default /var/tmp/pgsim:5544)
node tests/ui.js              # renders every screen with fake data in headless Chromium (needs playwright)
```
