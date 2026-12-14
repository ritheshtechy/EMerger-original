// What the app shows. Read as the signed-in person, so Supabase row-level security decides
// which rows come back: members get only their own, the owner gets everything.
const { asUser } = require('./db');

async function me(user) {
  return asUser(user, async c => {
    const p = (await c.query('select * from profiles where id = auth.uid()')).rows[0] || null;
    const ow = p ? false : (await c.query('select public.is_owner_email() as r')).rows[0].r;
    return { user: { id: user.id, email: user.email }, profile: p, isOwnerEmail: !!ow };
  });
}

async function state(user) {
  return asUser(user, async c => {
    const q = async (sql, ...a) => (await c.query(sql, a)).rows;
    const [p] = await q('select role from profiles where id = auth.uid()');
    if (!p) return null;
    const D = {
      loans: await q('select * from loans order by id desc'),
      reps: await q('select * from repayments order by id desc'),
      lf: await q('select * from late_fees'),
      pr: await q('select * from profiles'),
      nt: await q('select * from notifications order by id desc limit 20'),
      lh: await q('select * from limit_history order by id desc limit 30'),
      set: Object.fromEntries((await q('select key, value from settings')).map(r => [r.key, Number(r.value)])),
      owner: (await q('select public.owner_info() as r'))[0].r || {},
    };
    if (p.role === 'owner') {
      D.led = await q('select * from ledger_entries order by id desc limit 30');
      D.au = await q('select * from audit_log order by id desc limit 30');
      D.iv = await q('select * from invites order by created_at desc');
      D.fs = (await q('select public.fund_summary() as r'))[0].r;
    }
    return D;
  });
}

// Owner-only full exports (ledger PDF, CSV backup). RLS still applies; we also check the role.
const TABLES = { loans: 'id', repayments: 'id', late_fees: 'loan_id', ledger_entries: 'id', limit_history: 'id', audit_log: 'id', profiles: 'created_at', invites: 'created_at', notifications: 'id', settings: 'key' };
async function exportTable(user, t, limit) {
  if (!Object.prototype.hasOwnProperty.call(TABLES, t)) return undefined;
  return asUser(user, async c => {
    const [p] = (await c.query('select role from profiles where id = auth.uid()')).rows;
    if (!p || p.role !== 'owner') return null;
    return (await c.query(`select * from ${t} order by ${TABLES[t]} desc limit $1`, [limit])).rows;
  });
}

module.exports = { me, state, exportTable };
