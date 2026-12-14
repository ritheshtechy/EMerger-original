// 100 simulations against the real Express API + the real Supabase SQL (supabase/*.sql) on Postgres.
// Each simulation gets a fresh database cloned from a template. Requests go over HTTP with a bearer
// token, exactly like the app; the server runs every query as that user with row-level security.
// Usage: PGHOST=/var/run/postgresql PGPORT=5432 node test/sim.js [name-filter]
const crypto = require('crypto');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client } = require('pg');
const db = require('../src/db');
const { createApp } = require('../src/app');

const H = { host: process.env.PGHOST || '/var/tmp/pgsim', port: +(process.env.PGPORT || 5544), user: process.env.PGUSER || 'postgres' };
const url = d => `postgresql://${H.user}@localhost/${d}?host=${encodeURIComponent(H.host)}&port=${H.port}`;
const OWNER_EMAIL = 'ritheshtechy@gmail.com'; // the owner email in supabase/schema_v1.sql
const AGREEMENT = 'LOAN AGREEMENT. ' + 'The borrower agrees to repay the principal on or before the due date. '.repeat(6);
const sha = t => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
const SIG = require('../src/rpc').SIG;
const TOKENS = new Map();
class Err extends Error {}
class AssertionError extends Error {}
let BASE, A; // A = admin connection (postgres) to the current test database

class World {
  constructor() { this.days = 0; this.users = {}; }
  async sql(q, ...a) { return (await A.query(q, a)).rows; }
  async one(q, ...a) { const r = (await A.query(q, a)).rows[0]; return r && r[Object.keys(r)[0]]; }
  async user(name, email) {
    const id = crypto.randomUUID(); email = (email || name + '@x.test').toLowerCase();
    await this.sql('insert into auth.users values($1,$2)', id, email);
    const token = 'tok-' + crypto.randomBytes(16).toString('hex'); TOKENS.set(token, { id, email });
    this.users[name] = { id, email, token }; return id;
  }
  async setDays(d) { this.days = d; await this.sql('update sim.clock set days=$1', d); }
  async http(who, method, p, body, extra = {}) {
    const h = { 'content-type': 'application/json', ...extra };
    if (who) h.authorization = 'Bearer ' + this.users[who].token;
    const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Err(j.error || 'HTTP ' + r.status);
    return j;
  }
  async call(who, fn, ...a) {
    const sig = Object.hasOwn(SIG, fn) ? SIG[fn] : [];
    const args = sig.length ? Object.fromEntries(sig.map(([k], i) => [k, a[i]]).filter(([, v]) => v !== undefined)) : { x: a[0] };
    return (await this.http(who, 'POST', '/api/rpc/' + fn, args)).data;
  }
  async state(who) { return this.http(who, 'GET', '/api/state'); }
  async daily() { await this.sql('select daily_job()'); } // what pg_cron does: no signed-in user
  async setup(members = 3, pool = 0) {
    await this.user('owner', OWNER_EMAIL); await this.call('owner', 'claim_owner', 'Owner', 'owner@upi', '9000000000');
    for (let i = 0; i < members; i++) await this.join('m' + i, String(9100000000 + i));
    if (pool) await this.call('owner', 'owner_cash', 'topup', pool);
  }
  async join(name, mob) { await this.user(name); const code = await this.call('owner', 'create_invite'); await this.call(name, 'join_app', code, name.toUpperCase(), name + '@upi', mob); }
  async sign(who, lid) { await this.call(who, 'sign_loan', lid, AGREEMENT, sha(AGREEMENT)); }
  status(lid) { return this.one('select status from loans where id=$1', lid); }
  outp(lid) { return this.one('select out_p($1)', lid); }
  latedue(lid) { return this.one('select late_due($1)', lid); }
  lastRep(lid) { return this.one('select max(id) from repayments where loan_id=$1', lid); }
  member() { return this.sql("select * from profiles where role='member'").then(r => r[0]); }
  async fullLoan(who, amt, approve = true) {
    const lid = await this.call(who, 'request_loan', amt);
    if (await this.status(lid) === 'pending_owner_approval' && approve) await this.call('owner', 'approve_loan', lid);
    if (await this.status(lid) === 'awaiting_signature') { await this.sign(who, lid); await this.call('owner', 'mark_paid', lid, 'UTR' + lid); }
    return lid;
  }
  async repay(who, lid, amt) {
    if (amt === undefined) amt = await this.outp(lid);
    await this.call(who, 'submit_repayment', lid, amt, 'R' + lid); await this.call('owner', 'confirm_repayment', await this.lastRep(lid));
  }
  // invariants checked at the end of every simulation (same as the original SQL test suite)
  async invariants() {
    const bad = [], q = s => this.one(s);
    if (await q('select pool_bal()') < 0) bad.push('pool balance negative');
    if (await q('select rev_bal()') < 0) bad.push('revenue negative');
    if (await q('select free_pool()') < 0) bad.push('free pool negative');
    const chk = async (s, m) => { const n = Number(await q(s)); if (n) bad.push(n + ' ' + m); };
    await chk('select count(*) from loans where out_p(id)<0', 'loan(s) with NEGATIVE outstanding principal');
    await chk("select count(*) from loans where status='closed' and (out_p(id)<>0 or late_due(id)<>0)", 'closed loan(s) still owing');
    await chk("select count(*) from loans where status in('active','overdue','defaulted') and out_p(id)=0 and late_due(id)=0", 'loan(s) fully paid but NOT closed');
    await chk("select count(*) from loans where status='defaulted' and out_p(id)=0", 'loan(s) defaulted although principal repaid');
    await chk("select count(*) from (select member_id from loans where status in('pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted') group by 1 having count(*)>1) x", 'member(s) with more than one live loan');
    await chk('select count(*) from late_fees where amount<=0', 'zero-amount late fee row(s)');
    const pool = await q('select pool_bal()'), rev = await q('select rev_bal()');
    const ep = await q(`select coalesce((select sum(amount) from ledger_entries where entry_type in('topup','withdrawal') or (entry_type='revenue_to_pool' and account='pool')),0)
      - coalesce((select sum(principal) from loans where disbursed_at is not null),0) + coalesce((select sum(principal_paid) from repayments where status='confirmed'),0)`);
    if (Number(ep) !== pool) bad.push(`pool ledger mismatch ${pool} vs ${ep}`);
    const er = await q(`select coalesce((select sum(disbursal_fee) from loans where disbursed_at is not null),0) + coalesce((select sum(fee+late_fee_paid) from repayments where status='confirmed'),0)
      - coalesce((select sum(amount) from ledger_entries where entry_type='revenue_to_pool' and account='pool'),0)`);
    if (Number(er) !== rev) bad.push(`revenue ledger mismatch ${rev} vs ${er}`);
    await chk("select count(*) from loans where disbursal_fee<0 or disbursal_fee>principal or (disbursal_fee<>round(principal*500/10000.0) and not exists(select 1 from audit_log where action='update_setting'))", 'loan(s) with wrong processing fee');
    return bad;
  }
}

// ------------------------------------------------------------------ scenarios
const SC = [];
const sc = (name, f) => SC.push([name, f]);
function assert(c, m) { if (!c) throw new AssertionError(m || 'assertion failed'); }
async function expectErr(w, part, who, fn, ...a) {
  try { await w.call(who, fn, ...a); } catch (e) {
    if (!(e instanceof Err)) throw e;
    assert(e.message.toLowerCase().includes(part.toLowerCase()), `expected "${part}", got "${e.message}"`); return e.message;
  }
  throw new AssertionError(`${fn}(${a.join(',')}) should fail with "${part}" but succeeded`);
}
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const E6 = 10 ** 6, E7 = 10 ** 7;
const days = async (w, from, to, twice) => { for (const d of range(from, to)) { await w.setDays(d); await w.daily(); if (twice) await w.daily(); } };

sc('owner claims with configured email', async w => { await w.setup(0); assert(await w.one('select role from profiles') === 'owner'); });
sc('non-owner email cannot claim owner', async w => { await w.user('x'); await expectErr(w, 'not the owner', 'x', 'claim_owner', 'X', 'x@upi', '9123456789'); });
sc('second owner claim refused', async w => { await w.setup(0); await w.user('x', OWNER_EMAIL.toUpperCase()); await expectErr(w, 'Owner already exists', 'x', 'claim_owner', 'X', 'x@u', '9123456780'); });
sc('member joins with invite code', async w => { await w.setup(1); assert((await w.member()).current_limit === 100000); });
sc('invite code is single-use', async w => {
  await w.setup(0); const code = await w.call('owner', 'create_invite'); await w.user('a'); await w.user('b');
  await w.call('a', 'join_app', code, 'A', 'a@u', '9111111111'); await expectErr(w, 'Invalid or expired', 'b', 'join_app', code, 'B', 'b@u', '9222222222');
});
sc('invite code case/space-insensitive', async w => { await w.setup(0); const c = await w.call('owner', 'create_invite'); await w.user('a'); await w.call('a', 'join_app', '  ' + c.toLowerCase() + ' ', 'A', 'a@u', '9111111111'); });
sc('expired invite refused', async w => {
  await w.setup(0); const c = await w.call('owner', 'create_invite'); await w.sql("update invites set expires_at=now()-interval '1 s'"); await w.user('a');
  await expectErr(w, 'Invalid or expired', 'a', 'join_app', c, 'A', 'a@u', '9111111111');
});
sc('bogus invite code refused', async w => { await w.setup(0); await w.user('a'); await expectErr(w, 'Invalid or expired', 'a', 'join_app', 'NOPE', 'A', 'a@u', '9111111111'); });
sc('duplicate mobile refused', async w => { await w.setup(1); const c = await w.call('owner', 'create_invite'); await w.user('z'); await expectErr(w, 'already registered', 'z', 'join_app', c, 'Z', 'z@u', '9100000000'); });
sc('invalid mobile refused (5xxxxx, 9 digits, letters)', async w => {
  await w.setup(0); await w.user('a');
  for (const m of ['5123456789', '912345678', '91234567890', 'abcdefghij', null]) { const c = await w.call('owner', 'create_invite'); await expectErr(w, 'valid 10 digit', 'a', 'join_app', c, 'A', 'a@u', m); }
});
sc('owner email cannot join as member', async w => { await w.user('owner', OWNER_EMAIL); await w.call('owner', 'claim_owner', 'O', 'o@u', '9000000000'); await w.user('o2', OWNER_EMAIL); await expectErr(w, 'owner setup', 'o2', 'join_app', 'X', 'n', 'u', '9111111111'); });
sc('already-joined member cannot join again', async w => { await w.setup(1); const c = await w.call('owner', 'create_invite'); await expectErr(w, 'Already joined', 'm0', 'join_app', c, 'A', 'a', '9333333333'); });
sc('set_my_mobile only when missing', async w => { await w.setup(1); await expectErr(w, 'already set', 'm0', 'set_my_mobile', '9444444444'); });
sc('signed-out caller and fake token refused', async w => {
  await w.setup(1, E6); await expectErr(w, 'sign in', null, 'request_loan', 50000);
  let ok = false; try { await w.http(null, 'POST', '/api/rpc/request_loan', { amt: 50000 }, { authorization: 'Bearer tok-forged-0000000000000000' }); } catch (e) { ok = /sign in/i.test(e.message); }
  assert(ok, 'forged token accepted'); assert(Number(await w.one('select count(*) from loans')) === 0);
});
sc('member cannot call owner-only functions', async w => {
  await w.setup(1, E6); const m0 = w.users.m0.id;
  for (const [fn, a] of [['approve_loan', [1]], ['mark_paid', [1, 'x']], ['owner_cash', ['topup', 100]], ['set_limit', [m0, 1e9]], ['set_status', [m0, 'active']],
    ['create_invite', []], ['fund_summary', []], ['confirm_repayment', [1]], ['daily_job', []], ['update_setting', ['fee_rate_bps', 0]]])
    await expectErr(w, 'Owner only', 'm0', fn, ...a);
});
sc('member sees only own loans/profile (row-level security)', async w => {
  await w.setup(2, E6); await w.fullLoan('m0', 50000); await w.fullLoan('m1', 50000);
  const d = await w.state('m0'); assert(d.loans.length === 1 && d.pr.length === 1 && !d.led && !d.au && !d.fs && !d.iv, 'member saw other data');
  assert((await w.state('owner')).loans.length === 2);
  let ok = false; try { await w.http('m0', 'GET', '/api/export/ledger_entries'); } catch (e) { ok = /owner/i.test(e.message); } assert(ok, 'member exported ledger');
});
sc('owner cannot request a loan', async w => { await w.setup(0, E6); await expectErr(w, 'Members only', 'owner', 'request_loan', 50000); });
sc('below minimum loan refused', async w => { await w.setup(1, E6); await expectErr(w, 'Minimum loan', 'm0', 'request_loan', 49999); });
sc('above limit refused', async w => { await w.setup(1, E6); await expectErr(w, 'Above your limit', 'm0', 'request_loan', 100001); });
sc('zero / negative refused; fractional / text / object invalid', async w => {
  await w.setup(1, E6); await expectErr(w, 'Minimum', 'm0', 'request_loan', 0); await expectErr(w, 'Minimum', 'm0', 'request_loan', -500);
  for (const a of [50000.5, 'abc', { $gt: 0 }]) await expectErr(w, 'Invalid input', 'm0', 'request_loan', a);
});
sc('auto-approve at exactly 50% of limit', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50000); assert(await w.status(lid) === 'awaiting_signature'); });
sc('above 50% needs owner approval', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50001); assert(await w.status(lid) === 'pending_owner_approval'); });
sc('one live loan per member', async w => { await w.setup(1, E6); await w.call('m0', 'request_loan', 50000); await expectErr(w, 'already have', 'm0', 'request_loan', 50000); });
sc('suspended member cannot borrow', async w => { await w.setup(1, E6); await w.call('owner', 'set_status', w.users.m0.id, 'suspended'); await expectErr(w, 'suspended', 'm0', 'request_loan', 50000); });
sc('blocked member cannot borrow', async w => { await w.setup(1, E6); await w.call('owner', 'set_status', w.users.m0.id, 'blocked'); await expectErr(w, 'blocked', 'm0', 'request_loan', 50000); });
sc('invalid status value refused', async w => { await w.setup(1); await expectErr(w, 'Invalid status', 'owner', 'set_status', w.users.m0.id, 'god'); });
sc('5% processing fee: ₹1000 -> fee ₹50', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); assert(await w.one('select disbursal_fee from loans where id=$1', lid) === 5000); });
sc('fee rounding on odd paise (₹500.01)', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 50001); assert(await w.one('select disbursal_fee from loans where id=$1', lid) === 2500); });
sc('happy path: borrow, repay in full on time, limit grows', async w => {
  await w.setup(1, E7); const lid = await w.fullLoan('m0', 100000); await w.repay('m0', lid);
  assert(await w.status(lid) === 'closed' && (await w.member()).current_limit === 200000);
});
sc('partial repayments then close', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const a of [10000, 25000, 1]) await w.repay('m0', lid, a);
  assert(await w.outp(lid) === 64999); await w.repay('m0', lid); assert(await w.status(lid) === 'closed');
});
sc('repay more than owed refused', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await expectErr(w, 'between', 'm0', 'submit_repayment', lid, 100001, 'u'); });
sc('repay zero refused', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await expectErr(w, 'between', 'm0', 'submit_repayment', lid, 0, 'u'); });
sc('second pending repayment refused', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await w.call('m0', 'submit_repayment', lid, 100, 'a');
  await expectErr(w, 'already awaiting', 'm0', 'submit_repayment', lid, 100, 'b');
});
sc('rejected repayment does not reduce balance', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await w.call('m0', 'submit_repayment', lid, 5000, 'bad');
  await w.call('owner', 'reject_repayment', await w.lastRep(lid)); assert(await w.outp(lid) === 100000);
});
sc("member cannot repay someone else's loan", async w => { await w.setup(2, E6); const lid = await w.fullLoan('m0', 50000); await expectErr(w, 'No repayable', 'm1', 'submit_repayment', lid, 100, 'x'); });
sc('confirm same repayment twice refused', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await w.call('m0', 'submit_repayment', lid, 100, 'a'); const r = await w.lastRep(lid);
  await w.call('owner', 'confirm_repayment', r); await expectErr(w, 'Not pending', 'owner', 'confirm_repayment', r);
});
sc('mark_paid twice refused', async w => {
  await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50000); await w.sign('m0', lid); await w.call('owner', 'mark_paid', lid, 'U1');
  await expectErr(w, 'Not awaiting payout', 'owner', 'mark_paid', lid, 'U2');
});
sc('cannot pay out before signature', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50000); await expectErr(w, 'Not awaiting payout', 'owner', 'mark_paid', lid, 'U'); });
sc('sign with tampered fingerprint refused', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50000); await expectErr(w, 'fingerprint', 'm0', 'sign_loan', lid, AGREEMENT, 'ab'.repeat(32)); });
sc('sign with short agreement refused', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50000); await expectErr(w, 'missing', 'm0', 'sign_loan', lid, 'short', sha('short')); });
sc('sign with unicode agreement (₹, Hindi) works', async w => {
  await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50000); const t = AGREEMENT + ' ₹५००  ऋण समझौता';
  await w.call('m0', 'sign_loan', lid, t, sha(t)); assert(await w.status(lid) === 'awaiting_payout');
});
sc("member cannot sign someone else's loan", async w => { await w.setup(2, E6); const lid = await w.call('m0', 'request_loan', 50000); await expectErr(w, 'Nothing to sign', 'm1', 'sign_loan', lid, AGREEMENT, sha(AGREEMENT)); });
sc('member cancels pending request', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 60000); await w.call('m0', 'cancel_loan', lid); assert(await w.status(lid) === 'cancelled'); });
sc('member cannot cancel active loan', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000); await expectErr(w, 'Cannot cancel', 'm0', 'cancel_loan', lid); });
sc('owner rejects pending request', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 60000); await w.call('owner', 'reject_loan', lid); assert(await w.status(lid) === 'rejected'); });
sc('owner cannot reject active loan', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000); await expectErr(w, 'Cannot reject', 'owner', 'reject_loan', lid); });
sc('empty pool -> request queued', async w => { await w.setup(1); const lid = await w.call('m0', 'request_loan', 50000); assert(await w.status(lid) === 'queued'); });
sc('top-up releases queue', async w => { await w.setup(1); const lid = await w.call('m0', 'request_loan', 50000); await w.call('owner', 'owner_cash', 'topup', 50000); assert(await w.status(lid) === 'awaiting_signature'); });
sc('queue order respected & queue_move swaps', async w => {
  await w.setup(3); const a = await w.call('m0', 'request_loan', 50000); const b = await w.call('m1', 'request_loan', 50000);
  await w.call('owner', 'queue_move', b, -1); await w.call('owner', 'owner_cash', 'topup', 50000);
  assert(await w.status(b) === 'awaiting_signature' && await w.status(a) === 'queued');
});
sc('queue expiry by daily job', async w => {
  await w.setup(1); const lid = await w.call('m0', 'request_loan', 50000); await w.sql("update loans set queue_expires_at=now()-interval '1 s'"); await w.daily();
  assert(await w.status(lid) === 'expired');
});
sc('repayment frees pool for queued loan', async w => {
  await w.setup(2, 100000); const a = await w.fullLoan('m0', 100000); const b = await w.call('m1', 'request_loan', 50000); assert(await w.status(b) === 'queued');
  await w.repay('m0', a); assert(await w.status(b) === 'awaiting_signature');
});
sc('withdraw more than free pool refused', async w => { await w.setup(1, 100000); await w.call('m0', 'request_loan', 50000); await expectErr(w, 'Not enough free pool', 'owner', 'owner_cash', 'withdrawal', 50001); });
sc('withdraw exact free pool ok', async w => { await w.setup(1, 100000); await w.call('owner', 'owner_cash', 'withdrawal', 100000); assert(await w.one('select pool_bal()') === 0); });
sc('revenue_to_pool limited by revenue', async w => {
  await w.setup(1, E6); await w.fullLoan('m0', 100000); await w.call('owner', 'owner_cash', 'revenue_to_pool', 5000);
  await expectErr(w, 'Not enough revenue', 'owner', 'owner_cash', 'revenue_to_pool', 1);
});
sc('unknown cash kind / negative amount refused', async w => { await w.setup(0); await expectErr(w, 'Unknown kind', 'owner', 'owner_cash', 'steal', 1); await expectErr(w, 'Enter an amount', 'owner', 'owner_cash', 'topup', -1); });
sc('ledger is insert-only', async w => {
  await w.setup(0, 1000);
  let ok = false; try { await w.sql('update ledger_entries set amount=999999'); } catch (e) { ok = /insert-only/.test(e.message); } assert(ok, 'update allowed');
});
sc('owner limit override + history', async w => { await w.setup(1); await w.call('owner', 'set_limit', w.users.m0.id, 500000); assert(Number(await w.one('select count(*) from limit_history')) === 1); });
sc('set_limit zero / bad id refused', async w => { await w.setup(1); await expectErr(w, 'Invalid', 'owner', 'set_limit', w.users.m0.id, 0); await expectErr(w, 'Invalid', 'owner', 'set_limit', 'not-a-uuid', 100); });
sc('due-soon reminders at 3 and 1 day, once per day', async w => {
  await w.setup(1, E6); await w.fullLoan('m0', 50000);
  await w.sql('update loans set due_date=_today()+3'); await w.daily(); await w.daily();
  await w.sql('update loans set due_date=_today()+1'); await w.daily(); await w.daily();
  assert(Number(await w.one("select count(*) from notifications where title='Due soon'")) === 2);
});
sc('overdue after due date, no fee during grace', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000); await days(w, 31, 38);
  assert(await w.status(lid) === 'overdue' && await w.latedue(lid) === 0);
});
sc('late fee 0.4%/day after grace, idempotent', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await days(w, 31, 41, true);
  assert(await w.latedue(lid) === 3 * 400, String(await w.latedue(lid)));
});
sc('default after grace+30 days suspends member', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await days(w, 31, 70);
  assert(await w.status(lid) === 'defaulted' && (await w.member()).status === 'suspended'); assert(await w.latedue(lid) === 30 * 400);
});
sc('late repayment with fees closes loan, no limit raise', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await days(w, 31, 41);
  await w.repay('m0', lid); assert(await w.status(lid) === 'closed' && (await w.member()).current_limit === 100000);
});
sc('defaulted loan can still be repaid & closed', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await days(w, 31, 70);
  await w.repay('m0', lid); assert(await w.status(lid) === 'closed');
});
sc('late fee added between submit and confirm', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await days(w, 31, 39);
  await w.call('m0', 'submit_repayment', lid, await w.outp(lid), 'x'); await w.setDays(39); await w.daily();
  await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  await w.call('m0', 'submit_repayment', lid, 0, 'y'); await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  assert(await w.status(lid) === 'closed', `loan stuck in ${await w.status(lid)}`);
});
sc('fully-paid-principal loan does not default', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await days(w, 31, 39);
  await w.call('m0', 'submit_repayment', lid, await w.outp(lid), 'x'); await w.setDays(39); await w.daily(); await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  await days(w, 40, 80);
  assert((await w.member()).status === 'active', `member suspended and loan ${await w.status(lid)}`);
});
sc('unsigned loan does not hold the pool forever', async w => {
  await w.setup(2, 50000); const a = await w.call('m0', 'request_loan', 50000); await w.call('m1', 'request_loan', 50000);
  await w.sql("update loans set ready_at=now()-interval '8 days' where id=$1", a); await w.daily();
  assert(await w.status(a) !== 'awaiting_signature', 'awaiting_signature never expired');
});
sc("owner cannot approve a blocked member's pending loan", async w => {
  await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 60000); await w.call('owner', 'set_status', w.users.m0.id, 'blocked');
  await expectErr(w, 'blocked', 'owner', 'approve_loan', lid);
});
sc('concurrent double repayment submit (race)', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  await Promise.allSettled([0, 1, 2].map(i => w.call('m0', 'submit_repayment', lid, 100000, 'u' + i)));
  assert(Number(await w.one("select count(*) from repayments where status='pending'")) === 1, 'more than one submit accepted');
  for (const r of await w.sql("select id from repayments where status='pending'")) await w.call('owner', 'confirm_repayment', r.id).catch(() => {});
  assert(await w.outp(lid) >= 0);
});
sc('concurrent loan requests from same member (race)', async w => {
  await w.setup(1, E6); await Promise.allSettled(range(0, 5).map(() => w.call('m0', 'request_loan', 50000)));
  assert(Number(await w.one('select count(*) from loans')) === 1);
});
sc('concurrent approvals cannot over-commit pool', async w => {
  await w.setup(3, 120000); const ids = []; for (const i of range(0, 3)) ids.push(await w.call('m' + i, 'request_loan', 60000 + i));
  await Promise.allSettled(ids.map(l => w.call('owner', 'approve_loan', l)));
  assert(await w.one('select free_pool()') >= 0);
});
sc('limit growth capped by pool ceiling', async w => {
  await w.setup(4, 400000); const lid = await w.fullLoan('m0', 100000); await w.repay('m0', lid);
  assert(await w.one('select current_limit from profiles where id=$1', w.users.m0.id) === 100000);
});
sc('mark_paid with empty/huge UTR', async w => {
  await w.setup(2, E6); const a = await w.call('m0', 'request_loan', 50000); await w.sign('m0', a); await w.call('owner', 'mark_paid', a, '');
  const b = await w.call('m1', 'request_loan', 50000); await w.sign('m1', b); await w.call('owner', 'mark_paid', b, 'X'.repeat(5000));
});
sc('XSS-ish names stored as plain text', async w => {
  await w.setup(0); const c = await w.call('owner', 'create_invite'); await w.user('h');
  await w.call('h', 'join_app', c, '<img src=x onerror=alert(1)>', '"><script>', '9555555555');
  assert((await w.member()).full_name.startsWith('<img'));
});
sc('SQL-injection-looking inputs are harmless', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000);
  await w.call('m0', 'submit_repayment', lid, 100, "'); drop table loans; --");
  await expectErr(w, 'Invalid input', 'm0', 'submit_repayment', '1; drop table loans', 100, 'x');
  let r = await fetch(BASE + '/api/rpc/request_loan;drop%20table%20loans', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + w.users.m0.token }, body: '{}' });
  assert(r.status === 404, 'rpc name not checked'); r = await fetch(BASE + '/api/export/loans%20--', { headers: { authorization: 'Bearer ' + w.users.owner.token } }); assert(r.status === 404, 'table not checked');
  assert(Number(await w.one('select count(*) from loans')) === 1);
});
sc('fund_summary numbers consistent', async w => {
  await w.setup(2, E6); const a = await w.fullLoan('m0', 100000); await w.repay('m0', a, 40000);
  const fs = await w.call('owner', 'fund_summary'); assert(fs.pool === E6 - 60000 && fs.outstanding === 60000 && fs.revenue === 5000, JSON.stringify(fs));
});
sc('owner_info exposes only name + UPI', async w => { await w.setup(1); assert(Object.keys(await w.call('m0', 'owner_info')).sort().join() === 'name,upi_id'); });
sc('member can repay while suspended', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000); await w.call('owner', 'set_status', w.users.m0.id, 'suspended'); await w.repay('m0', lid);
  assert(await w.status(lid) === 'closed');
});
sc('daily job by member refused, by owner ok', async w => { await w.setup(1); await expectErr(w, 'Owner only', 'm0', 'daily_job'); await w.call('owner', 'daily_job'); });
sc('closing on due date counts as on time', async w => {
  await w.setup(1, E7); const lid = await w.fullLoan('m0', 100000); await w.setDays(30); await w.daily(); await w.repay('m0', lid);
  assert(await w.one('select closed_on_time from loans where id=$1', lid) === true);
});
sc('repay one day late: not on time', async w => {
  await w.setup(1, E7); const lid = await w.fullLoan('m0', 100000); await w.setDays(31); await w.daily(); await w.repay('m0', lid);
  assert(await w.one('select closed_on_time from loans where id=$1', lid) === false);
});
sc('internal helpers are not reachable (_after_approval, run_queue, _notify, _audit)', async w => {
  await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 60000);
  for (const fn of ['_after_approval', 'run_queue', '_notify', '_audit', 'no_mutate', 'constructor', '__proto__', 'pg_sleep'])
    await expectErr(w, 'unknown action', 'm0', fn, lid);
  assert(await w.status(lid) === 'pending_owner_approval');
});
sc('late-fee-only repayment closes the loan', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); await days(w, 31, 39);
  await w.call('m0', 'submit_repayment', lid, await w.outp(lid), 'x'); await w.setDays(39); await w.daily(); await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  assert(await w.outp(lid) === 0 && await w.latedue(lid) === 400);
  await expectErr(w, 'between', 'm0', 'submit_repayment', lid, 1, 'y'); await w.repay('m0', lid, 0); assert(await w.status(lid) === 'closed');
});
sc('member cancels unsigned loan, pool goes to next in queue', async w => {
  await w.setup(2, 50000); const a = await w.call('m0', 'request_loan', 50000); const b = await w.call('m1', 'request_loan', 50000); assert(await w.status(b) === 'queued');
  await w.call('m0', 'cancel_loan', a); assert(await w.status(b) === 'awaiting_signature');
});
sc('unsigned loan expires after 7 days', async w => {
  await w.setup(1, 50000); const a = await w.call('m0', 'request_loan', 50000); await w.sql("update loans set ready_at=now()-interval '8 days'"); await w.daily();
  assert(await w.status(a) === 'expired' && await w.one('select free_pool()') === 50000);
});
sc('owner cancels a signed loan before paying it out', async w => { await w.setup(1, E6); const a = await w.call('m0', 'request_loan', 50000); await w.sign('m0', a); await w.call('owner', 'reject_loan', a); assert(await w.status(a) === 'rejected'); });
sc('owner cannot pay out to a blocked member', async w => {
  await w.setup(1, E6); const a = await w.call('m0', 'request_loan', 50000); await w.sign('m0', a); await w.call('owner', 'set_status', w.users.m0.id, 'blocked');
  await expectErr(w, 'blocked', 'owner', 'mark_paid', a, 'U');
});
sc('queued loan of suspended member is skipped by queue', async w => {
  await w.setup(2); const a = await w.call('m0', 'request_loan', 50000); const b = await w.call('m1', 'request_loan', 50000);
  await w.call('owner', 'set_status', w.users.m0.id, 'suspended'); await w.call('owner', 'owner_cash', 'topup', 50000);
  assert(await w.status(a) === 'queued' && await w.status(b) === 'awaiting_signature');
});
sc('owner changes a rule; audit logged; new loans use it', async w => {
  await w.setup(1, E6); await w.call('owner', 'update_setting', 'fee_rate_bps', 300);
  assert(Number(await w.one("select value from settings where key='fee_rate_bps'")) === 300 && Number(await w.one("select count(*) from audit_log where action='update_setting'")) === 1);
  const lid = await w.fullLoan('m0', 100000); assert(await w.one('select disbursal_fee from loans where id=$1', lid) === 3000);
  await w.call('owner', 'update_setting', 'fee_rate_bps', 500);
});
sc('unknown setting key refused; out-of-range values refused', async w => {
  await w.setup(1); await expectErr(w, 'Unknown setting', 'owner', 'update_setting', 'owner_email', 1);
  for (const [k, v, e] of [['fee_rate_bps', 5000, 'more than 20%'], ['auto_approve_pct', 101, '100%'], ['term_days', 0, '1 and 365'], ['min_loan', -1, '0 or more']])
    await expectErr(w, e, 'owner', 'update_setting', k, v);
});
sc('non-JSON writes refused; state of a non-member is refused', async w => {
  await w.setup(1, E6); await w.user('stranger');
  const r = await fetch(BASE + '/api/rpc/request_loan', { method: 'POST', headers: { authorization: 'Bearer ' + w.users.m0.token, 'content-type': 'application/x-www-form-urlencoded' }, body: 'amt=50000' });
  assert(r.status === 415, 'form post allowed ' + r.status);
  let ok = false; try { await w.state('stranger'); } catch (e) { ok = /join/i.test(e.message); } assert(ok, 'stranger got state');
  const me = await w.http('stranger', 'GET', '/api/me'); assert(me.profile === null && me.isOwnerEmail === false);
});

// -------- randomized whole-system runs; fill up to 100 simulations
function rng(seed) {
  let a = seed >>> 0; const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { random: f, int: (lo, hi) => lo + Math.floor(f() * (hi - lo + 1)), choice: x => x[Math.floor(f() * x.length)] };
}
function fuzz(seed) {
  return async w => {
    const r = rng(seed); const nm = r.int(2, 8); await w.setup(nm, r.choice([0, 50000, 300000, E6, E7]));
    for (let step = r.int(60, 160); step > 0; step--) {
      const who = 'm' + Math.floor(r.random() * nm), uid = w.users[who].id;
      const live = await w.sql("select id, status from loans where member_id=$1 and status not in('closed','rejected','cancelled','expired')", uid);
      const a = r.choice(['req', 'day', 'cash', 'limit', 'status', 'own', 'own', 'own']);
      try {
        if (a === 'req' && !live.length) await w.call(who, 'request_loan', r.choice([50000, 50001, 75000, 99999, 100000, r.int(40000, 400000)]));
        else if (a === 'day') { await w.setDays(w.days + r.choice([1, 1, 1, 3, 7])); await w.daily(); }
        else if (a === 'cash') await w.call('owner', 'owner_cash', r.choice(['topup', 'withdrawal', 'revenue_to_pool']), r.int(1, 300000));
        else if (a === 'limit') await w.call('owner', 'set_limit', uid, r.choice([50000, 100000, 300000]));
        else if (a === 'status') await w.call('owner', 'set_status', uid, r.choice(['active', 'active', 'active', 'active', 'suspended', 'blocked']));
        else if (a === 'own' && live.length) {
          const { id: lid, status: st } = live[0];
          if (st === 'pending_owner_approval') await w.call('owner', r.choice(['approve_loan', 'approve_loan', 'reject_loan']), lid);
          else if (st === 'queued') { if (r.random() < .3) await w.call(r.choice([who, 'owner']), r.choice(['cancel_loan', 'queue_move']), lid, -1); }
          else if (st === 'awaiting_signature') await w.sign(who, lid);
          else if (st === 'awaiting_payout') await w.call('owner', 'mark_paid', lid, 'U' + lid);
          else {
            const [pend] = await w.sql("select id from repayments where loan_id=$1 and status='pending'", lid);
            if (pend) await w.call('owner', r.choice(['confirm_repayment', 'confirm_repayment', 'confirm_repayment', 'confirm_repayment', 'reject_repayment']), pend.id);
            else {
              const o = await w.outp(lid);
              if (o > 0) await w.call(who, 'submit_repayment', lid, r.choice([o, o, Math.max(1, Math.floor(o / 2)), r.int(1, o)]), 'R');
              else if (await w.latedue(lid) > 0) await w.call(who, 'submit_repayment', lid, 0, 'LF');
            }
          }
        }
      } catch (e) { if (!(e instanceof Err)) throw e; }
    }
  };
}
for (let sd = 1000; SC.length < 100; sd++) sc(`random full-system run seed=${sd}`, fuzz(sd));

// ------------------------------------------------------------------ runner
(async () => {
  const admin = new Client({ ...H, database: 'postgres' }); await admin.connect();
  await admin.query('drop database if exists emerger_sim with (force)');
  execFileSync(path.join(__dirname, 'db/load.sh'), ['emerger_simbase'], { env: { ...process.env, PGHOST: H.host, PGPORT: String(H.port), PGUSER: H.user }, stdio: 'ignore' });
  const srv = createApp({ clientDir: '/nonexistent', limits: false, verify: async t => TOKENS.get(t) || null }).listen(0);
  BASE = 'http://127.0.0.1:' + srv.address().port;
  const only = process.argv[2] ? new RegExp(process.argv[2], 'i') : null;
  const res = []; let i = 0;
  for (const [name, f] of SC.slice(0, 100)) {
    i++; if (only && !only.test(name)) continue;
    await db.end(); require('../src/auth').clearCache(); TOKENS.clear();
    await admin.query('drop database if exists emerger_sim with (force)'); await admin.query('create database emerger_sim template emerger_simbase');
    process.env.SUPABASE_DB_URL = url('emerger_sim');
    A = new Client({ ...H, database: 'emerger_sim' }); await A.connect();
    const w = new World(); let st, why = '';
    try { await f(w); const bad = await w.invariants(); st = bad.length ? 'FAIL' : 'PASS'; why = bad.join('; '); }
    catch (e) { st = e instanceof AssertionError ? 'FAIL' : 'ERROR'; why = (e instanceof AssertionError ? '' : e.constructor.name + ': ') + String(e.message).split('\n')[0]; }
    await A.end();
    res.push([i, name, st, why]);
    console.log(`${String(i).padStart(3)} ${st.padEnd(5)} ${name}` + (why ? `\n      -> ${why}` : ''));
  }
  await db.end(); srv.close(); await admin.query('drop database if exists emerger_sim with (force)'); await admin.end();
  const n = s => res.filter(r => r[2] === s).length;
  console.log(`\nTOTAL ${res.length} PASS ${n('PASS')} FAIL ${n('FAIL')} ERROR ${n('ERROR')}`);
  process.exit(n('PASS') === res.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
