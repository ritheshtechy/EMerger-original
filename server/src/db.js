// Connection to the Supabase Postgres database.
// Every request runs as the signed-in person: we set the same JWT claims and the `authenticated`
// role that Supabase's own API sets, so auth.uid(), row-level security and the owner checks
// inside the SQL functions behave exactly as before.
const { Pool, types } = require('pg');

types.setTypeParser(20, v => Number(v)); // bigint -> number (paise and ids are far below 2^53)
types.setTypeParser(1082, v => v);       // date -> 'YYYY-MM-DD'

let pool;
function getPool() {
  if (!pool) {
    const url = process.env.SUPABASE_DB_URL;
    if (!url) throw new Error('SUPABASE_DB_URL is not set');
    const local = /localhost|127\.0\.0\.1|host=\//.test(url);
    pool = new Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: Number(process.env.DB_POOL_MAX) || (process.env.VERCEL ? 2 : 10), idleTimeoutMillis: 30000 });
    pool.on('error', e => console.error('db pool', e.message));
  }
  return pool;
}

// Run fn(client) in one transaction as `user` ({ id, email }) or as a signed-out visitor (null).
async function asUser(user, fn) {
  const c = await getPool().connect();
  try {
    await c.query('begin');
    const claims = user ? { sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated' } : { role: 'anon' };
    await c.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify(claims), user ? user.id : '']);
    await c.query(user ? 'set local role authenticated' : 'set local role anon');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

async function end() { const p = pool; pool = undefined; if (p) await p.end(); }
module.exports = { asUser, getPool, end };
