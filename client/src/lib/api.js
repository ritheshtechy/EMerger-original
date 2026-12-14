// Sign-in is Supabase Auth (Google). Everything else goes to our Express API with the Supabase
// access token. Live updates come from Supabase Realtime (row-level security applies there too).
import { createClient } from '@supabase/supabase-js';

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; this.server = true; }
}

let sb = null;
export async function supabase() {
  if (sb) return sb;
  const r = await fetch('/api/config');
  const c = await r.json();
  if (!c.supabaseUrl || !c.supabaseAnonKey) throw new Error('The server is missing SUPABASE_URL or SUPABASE_ANON_KEY.');
  sb = createClient(c.supabaseUrl, c.supabaseAnonKey, { auth: { flowType: 'pkce', storageKey: 'emerger-auth', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true } });
  return sb;
}
async function token() {
  const s = await supabase();
  const { data } = await s.auth.getSession();
  return data.session ? data.session.access_token : null;
}

async function req(method, path, body) {
  let r;
  try {
    const t = await token();
    const h = {};
    if (t) h.authorization = 'Bearer ' + t;
    if (body !== undefined) h['content-type'] = 'application/json';
    r = await fetch('/api' + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    const e = new Error('Network problem. Please try again. Nothing was changed.'); e.network = true; throw e;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(j.error || 'Something went wrong', r.status);
  return j;
}

export const api = {
  hasSession: async () => !!(await token()),
  me: () => req('GET', '/me'),
  state: () => req('GET', '/state'),
  rpc: async (name, args = {}) => (await req('POST', '/rpc/' + name, args)).data,
  exportTable: async (t, limit) => (await req('GET', '/export/' + t + (limit ? '?limit=' + limit : ''))).data,
  google: async () => {
    const s = await supabase();
    const { error } = await s.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/', queryParams: { prompt: 'select_account' } } });
    if (error) throw error;
  },
  // Sign out everywhere; if Supabase can't be reached, still forget the session on this device.
  logout: async () => { const s = await supabase(); const { error } = await s.auth.signOut(); if (error) { try { localStorage.removeItem('emerger-auth'); } catch { /* */ } } },
};

// Live updates: any change to rows this person can see triggers a reload. Returns a stop function.
export async function listen(onChange) {
  const s = await supabase();
  const ch = s.channel('live').on('postgres_changes', { event: '*', schema: 'public' }, onChange).subscribe();
  return () => { s.removeChannel(ch); };
}
export async function onSignedOut(cb) {
  const s = await supabase();
  const { data } = s.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') cb(); });
  return () => data.subscription.unsubscribe();
}
