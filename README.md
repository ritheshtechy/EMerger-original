# Emerger Loan

Emerger Loan is a private, invite-only lending circle. An owner keeps a pool of money. Members borrow from it, e-sign an agreement, repay by UPI, and their limit goes up each time they repay on time. Every movement of money is written to a ledger that can only be added to, never edited.

The app is built on the **MERN** stack:

| Layer | What | Where |
|---|---|---|
| **M**ongoDB | The database (MongoDB Atlas in production). Transactions are needed, so it must be a replica set; every Atlas cluster is one. | `server/src/models` |
| **E**xpress | The JSON API: all business rules, Google sign-in, live updates, the daily job | `server/` |
| **R**eact | The app people use: phone-first, installable on the home screen, PRD design | `client/` |
| **N**ode.js | Runs the server (Node 20 or newer) | |

## How it works

- **Sign-in:** Google OAuth on the server. The session is a signed, `httpOnly` cookie, so no token is ever visible to JavaScript in the browser.
- **All rules live on the server** (`server/src/services/actions.js`): limits, the 5% processing fee, approval, the queue, e-signing (with a SHA-256 fingerprint of the agreement), payout, repayments, late fees, default and limit growth. React only shows data and calls `POST /api/rpc/<action>`.
- **Money changes one at a time.** Every action runs in a MongoDB transaction that first writes one shared lock document, so two actions can never overlap. This stops, for example, two repayments being accepted at the same moment.
- **Privacy:** a member only ever receives their own rows. The owner receives everything (`server/src/services/state.js`).
- **Live updates:** the server sends a "changed" signal (Server-Sent Events) and open apps reload their data. They also check every 30 seconds in case the connection drops.
- **Daily job** (overdue, late fees, default, reminders, expiry): runs at midnight India time inside the server. `POST /api/cron/daily` (with `CRON_SECRET`) can also trigger it. It is safe to run more than once a day.
- **Money** is stored in whole paise (integers), so there are no rounding errors.

## Run it on your computer

You need Node 20+ and a MongoDB replica set: either a free Atlas cluster, or a local `mongod --replSet rs0` with `rs.initiate()` run once.

```bash
cp .env.example server/.env
```
Then fill in `server/.env`.

```bash
npm --prefix server install
npm --prefix client install
```

Start the API on port 8080:
```bash
npm run dev:server
```

In a second terminal, start the React app on port 5173. It sends `/api` requests to port 8080:
```bash
npm run dev:client
```

For local Google sign-in, add `http://localhost:8080/api/auth/google/callback` as an authorised redirect URI on your Google OAuth client, and set `PUBLIC_URL=http://localhost:8080`. Then use the built app at `http://localhost:8080` (`npm run build`, then `npm start`).

## Tests

```bash
MONGODB_URI="mongodb://127.0.0.1:27017/emerger_test?replicaSet=rs0" npm test
```
This runs **100 simulations** against the real API over HTTP: sign-up, permissions, fees, the queue, late fees, default, concurrent requests, injection attempts and random whole-system runs. It checks pool and revenue ledger invariants after each one. Use a database you don't need, because it is wiped.

```bash
MONGODB_URI="mongodb://127.0.0.1:27017/emerger_ui?replicaSet=rs0" npm run test:ui
```
This drives the built React app in Chromium (Playwright) at 360, 390, 768 and 1280px, opening every member and owner screen and running the main flows. Add `AXE=/path/to/axe.min.js` to also run accessibility checks.

## Deploy: Render + MongoDB Atlas

1. **MongoDB Atlas:**
   - Create a cluster (the free M0 is enough).
   - Create a database user.
   - Under Network Access, allow `0.0.0.0/0` (Render has no fixed IP on lower plans).
   - Copy the `mongodb+srv://…` connection string and add a database name, e.g. `/emerger`.
2. **Google OAuth:**
   - In Google Cloud Console, go to APIs & Services > Credentials and create an OAuth client of type *Web application*.
   - Authorised redirect URI: `https://<your-app>.onrender.com/api/auth/google/callback`.
3. **Render:**
   - Go to New > Blueprint and pick this repository. It reads `render.yaml`.
   - Fill in `MONGODB_URI`, `OWNER_EMAIL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_URL` (the `https://…onrender.com` address) and the cron job's `APP_URL`.
   - `JWT_SECRET` and `CRON_SECRET` are generated for you.
4. Open the site and sign in with the owner's Google account to set up the pool. Members then join with invite codes.

Render builds with `npm run build` and starts with `npm start`. A push to `main` redeploys.

The web service uses the `starter` plan so it is always on and the built-in midnight job runs. On the free plan the service sleeps, so keep the `emerger-daily` cron job: it wakes the app and runs the job.

## Move existing data from Supabase

The old version ran on Supabase. To copy everything (members, loans, repayments, late fees, ledger, audit log, settings) into MongoDB:

```bash
cd server
npm install
```

Check first, without writing anything:
```bash
SUPABASE_DB_URL="postgresql://postgres:PASSWORD@db.xxxx.supabase.co:5432/postgres" \
MONGODB_URI="mongodb+srv://…/emerger" npm run migrate:supabase -- --dry-run
```

Then run the real copy:
```bash
SUPABASE_DB_URL="postgresql://postgres:PASSWORD@db.xxxx.supabase.co:5432/postgres" \
MONGODB_URI="mongodb+srv://…/emerger" npm run migrate:supabase
```

What the migration does:
- It copies everything in one transaction, and only into an empty database.
- It checks that the pool and revenue balances match exactly. If they don't, it writes nothing.
- Loan and receipt numbers stay the same, and new ones continue after the highest old number.
- Members sign in with the same Google account. On first sign-in their profile is linked by their verified Google email.
- Nothing is changed in Supabase. Keep it until you have checked the new app.

`SUPABASE_DB_URL` is in Supabase > Project Settings > Database > Connection string (URI).
