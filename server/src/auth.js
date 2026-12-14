// Sign-in is done by Supabase Auth (Google) in the browser. The app sends the Supabase access token
// as "Authorization: Bearer ...". We ask Supabase Auth who it belongs to (so expired or signed-out
// tokens are refused), and cache the answer for one minute.
const crypto = require('crypto');

const cache = new Map(); // sha256(token) -> { user, until }
async function supabaseVerify(token) {
  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const r = await fetch(base + '/auth/v1/user', { headers: { apikey: process.env.SUPABASE_ANON_KEY || '', authorization: 'Bearer ' + token } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? { id: u.id, email: (u.email || '').toLowerCase() } : null;
}

// verify(token) -> { id, email } | null. Tests pass their own.
function middleware(verify = supabaseVerify) {
  return async (req, _res, next) => {
    req.user = null;
    const m = /^Bearer (.{20,4096})$/.exec(req.get('authorization') || '');
    if (!m) return next();
    const key = crypto.createHash('sha256').update(m[1]).digest('hex'), hit = cache.get(key);
    if (hit && hit.until > Date.now()) { req.user = hit.user; return next(); }
    try {
      const user = await verify(m[1]);
      if (user) {
        if (cache.size > 2000) cache.clear();
        cache.set(key, { user, until: Date.now() + 60000 });
      }
      req.user = user;
    } catch (e) { console.error('token check failed', e.message); }
    next();
  };
}

module.exports = { middleware, supabaseVerify, clearCache: () => cache.clear() };
