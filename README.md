# Emerger Loan

Emerger Loan is a private, invite-only lending circle. An owner keeps a pool of money. Members borrow from it, e-sign an agreement, repay by UPI, and their limit goes up each time they repay on time. Every movement of money is written to a ledger that can only be added to, never edited.

## The stack (PERN: Postgres, Express, React, Node), hosted on Vercel

| Part | What | Where |
|---|---|---|
| **React** | The app people use: phone-first, installable on the home screen, PRD design | `client/` |
| **Express on Node.js** | The API the app calls, running as a Vercel serverless function | `server/`, `api/index.js` |
| **Supabase** | Postgres database with all the loan rules, Google sign-in, live updates and the midnight job | `supabase/` |

### How a request flows

1. The member signs in with Google through **Supabase Auth**. This is the same login as before, so existing members keep their accounts.
2. The React app sends each request to **Express**, carrying the member's Supabase login token.
3. Express asks Supabase Auth to confirm the token is genuine, then runs the query in Postgres **as that member**. It does this the same way Supabase's own API does: the `authenticated` role plus the JWT claims.
4. So every rule in `supabase/*.sql` still applies exactly as written, and row-level security limits each member to their own rows. This covers fees, approval, the queue, e-signing with a SHA-256 fingerprint, payout, repayments, late fees, default and limit growth.
5. **Live updates** come from Supabase Realtime. The app also checks every 30 seconds in case that connection drops.
6. The **daily job** (overdue, late fees, default, reminders, expiry) runs in Supabase with `pg_cron` at midnight India time. The owner can also run it from More → Run daily job now.
7. **Money** is stored in whole paise (integers), so there are no rounding errors.

## Supabase setup

Run these in Supabase → SQL Editor, in this order. Skip any your project already has.

1. `supabase/schema_v1.sql`. Before running, set the owner email near the top.
2. `supabase/migration_google_mobile.sql`
3. `supabase/migration_esign.sql`
4. `supabase/migration_processing_fee.sql`
5. `supabase/migration_fixes_v2.sql` (bug fixes found by the simulations)
6. `supabase/migration_settings.sql` (lets the owner change rules from the app)

## Run it on your computer

```bash
cp .env.example server/.env
```
Then fill in `server/.env` with the three values from your Supabase project.

```bash
npm install
npm --prefix client install
```

Start the API on port 8080:
```bash
npm run dev:server
```

In a second terminal, start the React app on port 5173:
```bash
npm run dev:client
```

For local sign-in, add `http://localhost:5173` under Supabase → Authentication → URL Configuration → Redirect URLs.

## Tests

You need a local Postgres 16. The tests build a throwaway database from `supabase/*.sql`, with a small stand-in for Supabase's `auth` schema (`server/test/db/shim.sql`).

```bash
PGHOST=/var/run/postgresql PGPORT=5432 npm test
```
This runs **100 simulations** through the real Express API against the real SQL: sign-up, permissions, row-level security, fees, the queue, late fees, default, concurrent requests, injection attempts and random whole-system runs. It checks pool and revenue ledger invariants after each one.

```bash
PGHOST=/var/run/postgresql PGPORT=5432 npm run test:ui
```
This drives the built React app in Chromium (Playwright) at 360, 390, 768 and 1280px, opening every member and owner screen and running the main flows. Add `AXE=/path/to/axe.min.js` to also run accessibility checks.

## Deploy on Vercel

`vercel.json` tells Vercel what to do:
- Build the React app into `client/dist` and serve it from Vercel's CDN.
- Run the Express API as one serverless function (`api/index.js`) for every `/api/*` request.

Steps:
1. Vercel → your project → **Settings → General**:
   - **Root Directory** must be empty (the repository root), not `app`.
   - **Framework Preset**: Other.
   - Leave the Build and Output settings off "Override". `vercel.json` sets them.
2. **Settings → Environment Variables**, for Production and Preview:

   | Name | Where to find it in Supabase |
   |---|---|
   | `SUPABASE_URL` | Project Settings → API → Project URL |
   | `SUPABASE_ANON_KEY` | Project Settings → API → `anon` `public` key |
   | `SUPABASE_DB_URL` | **Connect → Transaction pooler** (port 6543), with your database password filled in |

   Use the **Transaction pooler**: serverless functions open many short connections, and the pooler handles that.
3. **Settings → Functions → Function Region**: pick the region closest to your Supabase project, e.g. Mumbai (`bom1`).
4. Deploy: push to `main`, or open a Preview deployment of a branch first.
5. Supabase → Authentication → URL Configuration: keep your Vercel address as **Site URL**, and add any preview addresses you test with under **Redirect URLs**.
