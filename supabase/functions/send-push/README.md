# send-push: alerts when the app is closed

One-time setup. The private key and secrets below must never be committed to git.

1. **Make a key pair** (any computer with Node):
   `npx web-push generate-vapid-keys`
   It prints a public key and a private key.
2. **Public key into the app:** put the public key in `app/config.js` as `vapid: '...'`. It is safe to commit.
3. **Create the function:** Supabase Dashboard > Edge Functions > new function named `send-push`, paste `index.ts`.
   Turn **Verify JWT** off for this function. (CLI alternative: `supabase functions deploy send-push --no-verify-jwt`.)
4. **Secrets** (Edge Functions > Secrets):
   - `VAPID_PUBLIC_KEY` = the public key
   - `VAPID_PRIVATE_KEY` = the private key
   - `VAPID_SUBJECT` = `mailto:your-email`
   - `PUSH_SECRET` = a long random string you make up (32+ characters)
5. **Database:** run `supabase/migration_push.sql`, then run this with your own values:
   ```sql
   insert into app_config(key,value) values
    ('push_url','https://YOUR-PROJECT-REF.supabase.co/functions/v1/send-push'),
    ('push_secret','THE-SAME-VALUE-AS-PUSH_SECRET')
   on conflict (key) do update set value=excluded.value;
   ```
6. **Each person** opens the bell, then turns **Device alerts** on, on each phone or computer.
   On iPhone, first Share > Add to Home Screen and open the app from the icon.

To check it end to end, turn alerts on, close the app completely, then have the owner generate an invite or approve a request: the member's device should show an alert.
Edge Function logs show `sent` and `removed` counts for every push.
