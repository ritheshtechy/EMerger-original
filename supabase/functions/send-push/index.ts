// Supabase Edge Function: sends one web-push message to every device a user has registered.
// Called by the database trigger `notifications_push` (see supabase/migration_push.sql) with a shared secret.
// Required secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you@example.com), PUSH_SECRET.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
// Deploy with JWT verification OFF (the shared secret protects it): supabase functions deploy send-push --no-verify-jwt
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const need = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`${k} is not set`); return v; };
const same = (a: string, b: string) => a.length === b.length && [...a].reduce((x, c, i) => x | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  if (!same(req.headers.get("x-push-secret") ?? "", need("PUSH_SECRET"))) return new Response("forbidden", { status: 403 });

  const { user_id, id, title, body } = await req.json();
  if (!user_id || !title) return new Response("bad request", { status: 400 });

  webpush.setVapidDetails(need("VAPID_SUBJECT"), need("VAPID_PUBLIC_KEY"), need("VAPID_PRIVATE_KEY"));
  const db = createClient(need("SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"));
  const { data: subs } = await db.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", user_id);

  const payload = JSON.stringify({ id, title, body });
  const gone: number[] = [];
  let sent = 0;
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: "high" });
      sent++;
    } catch (e) {
      // 404 / 410 mean the browser removed the subscription: forget it.
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.id); else console.error("push failed", e?.statusCode);
    }
  }));
  if (gone.length) await db.from("push_subscriptions").delete().in("id", gone);
  return new Response(JSON.stringify({ sent, removed: gone.length }), { headers: { "content-type": "application/json" } });
});
