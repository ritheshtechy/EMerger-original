# EMerger security

Audit date: 15 Dec 2026. Scope: the Supabase SQL (all migrations), the web app in `app/`, and the Vercel headers.

## How it was tested
- **Real database, Supabase-style permissions.** The real SQL was loaded into Postgres with Supabase's default permissions, which open every new table and function to `anon` and `authenticated`.
- **Attacks as three kinds of user:** a signed-out visitor, a signed-in stranger with no invite, and a member. Each one tried to write or empty every table directly, run every owner-only and internal function, read other people's data, sign a changed agreement, reuse UTRs and store HTML or script text.
- **Automated security tests.** `tests/sim.py` now has these as tests (132 tests, all pass). `tests/ui.js` checks that HTML in names and payees is shown as plain text (76 screen tests, all pass).

## Found and fixed (`supabase/migration_security_v1.sql`)
| # | Severity | Problem | Fix |
|---|---|---|---|
| 1 | High | `TRUNCATE` ignores row-level security, and Supabase grants it to `anon` and `authenticated`. A direct database connection as an app role could empty the money ledger. (Supabase's normal API cannot send `TRUNCATE`, but the right should not exist.) | App roles keep **read only** on tables; no direct writes or `TRUNCATE`. Future tables get no write rights by default. |
| 2 | High | The loan and Fund agreement text came from the phone. A member could sign their own text (for example "I owe nothing"), and it was stored as the signed agreement. | The server writes the agreement (`loan_agreement`, `fund_agreement`). Signing is refused unless the member signs exactly that text. |
| 3 | High | Any UTR was accepted, including `1`, empty, or the same UTR used again. An owner in a hurry could confirm a fake or reused payment. | A member's UTR must be 12 digits and is refused if it was already used for any repayment or Fund payment (a rejected one may be sent again). |
| 4 | Medium | Any text was accepted as a UPI ID at sign-up, and payouts go to that ID. | The UPI ID must look like `name@bank`. Names are limited to 80 characters. |
| 5 | Low | A stranger who signed in with Google without an invite could read the owner's name and UPI ID. | `owner_info` returns nothing until the person has joined. |

## Already correct
- Row-level security is on for every table. Members see only their own loans, funds and Pay records, and the owner cannot see members' Pay records.
- Every money action runs on the server, takes a lock against double-submits, and checks the user's role. Members cannot run owner or internal functions; signed-out visitors cannot run anything.
- Money ledger rows cannot be edited or deleted (the `no_mutate` trigger).
- Invite codes are random (48 bits), expire after 7 days and work once.
- The owner's UPI ID cannot be changed from the app.
- The web app has a strict Content-Security-Policy (no inline scripts), HSTS and `X-Frame-Options: DENY`. Every user-typed text is shown escaped.
- Only the public `anon` key is in the app. No secret key is in the repository or its history.

## Your checklist before real money (cannot be done in code)
1. **Run the migration.** Supabase → SQL Editor → paste `supabase/migration_security_v1.sql` → Run. Then deploy the new app (merge to `main`).
2. **Allow only Google sign-in.** Supabase → Authentication → Sign In / Providers: keep **Google** on and turn **Email** and **Phone** off.
3. **Allow only your site's address.** Supabase → Authentication → URL Configuration: set the Site URL and Redirect URLs to your Vercel address only.
4. **Protect the owner Google account.** It controls the whole app, so turn on 2-Step Verification (a passkey is best) and never share it.
5. **Check every UTR in your bank app before you confirm it.** The app cannot see your bank. Confirm only when your bank app shows that UTR **and** that amount received. This is the most important rule.
6. **Keep secrets secret.** Never put the `service_role` key or the database password into the app, a chat or GitHub. If one leaks, reset it in Supabase → Project Settings.
7. **Back up.** Turn on Supabase backups (or export the tables monthly) so a mistake cannot lose the records.
8. **Lock the app on your phone.** Set the EMerger app PIN and the phone's screen lock. Anyone holding an unlocked phone that is signed in can act as you.
9. **Legal.** Lending money for fees, and taking Fund deposits with a promised 12%, may need a licence. Taking deposits from people can be an offence under India's Banning of Unregulated Deposit Schemes Act 2019, and many states have money-lending laws. Ask a CA or lawyer before you take real deposits.
