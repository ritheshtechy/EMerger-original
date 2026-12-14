// 100 simulations against the real Express API + MongoDB (a replica set: transactions are required).
// Usage: MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0 npm test
// Each simulation starts from an empty database. Requests go over HTTP with real session cookies.
// The clock is shifted in-process to simulate days passing.
const crypto = require('crypto');
const mongoose = require('mongoose');
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.OWNER_EMAIL = 'owner@example.test';
process.env.CRON_SECRET = 'test-cron-secret-0123456789';
const M = require('../src/models');
const C = require('../src/services/core');
const clock = require('../src/lib/clock');
const auth = require('../src/auth');
const { createApp } = require('../src/app');

const OWNER_EMAIL = process.env.OWNER_EMAIL;
const AGREEMENT = 'LOAN AGREEMENT. ' + 'The borrower agrees to repay the principal on or before the due date. '.repeat(6);
const sha = t => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
const SIG = {
  claim_owner: ['nm', 'upi', 'mob'], join_app: ['ic', 'nm', 'upi', 'mob'], set_my_mobile: ['mob'], create_invite: [],
  request_loan: ['amt'], approve_loan: ['lid'], reject_loan: ['lid'], cancel_loan: ['lid'], sign_loan: ['lid', 'txt', 'h'],
  queue_move: ['lid', 'dir'], run_queue: [], mark_paid: ['lid', 'utr'], submit_repayment: ['lid', 'pa', 'utr'],
  confirm_repayment: ['rid'], reject_repayment: ['rid'], owner_cash: ['kind', 'amt'], set_limit: ['mid', 'amt'],
  set_status: ['mid', 'st'], update_setting: ['k', 'v'], daily_job: [], fund_summary: [], owner_info: [], is_owner_email: [],
  _after_approval: ['lid'], _notify: ['u', 't', 'b'], _audit: ['a', 'b', 'c', 'd'],
};
class Err extends Error {}
let BASE;

class World {
  constructor() { this.days = 0; this.users = {}; clock.setOffsetDays(0); }
  user(name, email) { const sub = crypto.randomUUID(); email = (email || name + '@x.test').toLowerCase(); this.users[name] = { sub, email, cookie: auth.COOKIE + '=' + auth.sign(sub, email) }; return sub; }
  async id(name) { return (await M.Profile.findOne({ google_sub: this.users[name].sub }).lean())._id; }
  async http(who, method, path, body) {
    const h = { 'content-type': 'application/json' };
    if (who) h.cookie = this.users[who].cookie;
    const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Err(j.error || 'HTTP ' + r.status);
    return j;
  }
  async call(who, fn, ...a) {
    clock.setOffsetDays(this.days);
    const sig = Object.hasOwn(SIG, fn) ? SIG[fn] : [];
    const args = Object.fromEntries(sig.map((k, i) => [k, a[i]]).filter(([, v]) => v !== undefined));
    return (await this.http(who, 'POST', '/api/rpc/' + fn, args)).data;
  }
  async state(who) { return this.http(who, 'GET', '/api/state'); }
  async daily() {
    clock.setOffsetDays(this.days);
    const r = await fetch(BASE + '/api/cron/daily', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.CRON_SECRET }, body: '{}' });
    if (!r.ok) throw new Error('daily failed ' + r.status + ' ' + await r.text());
  }
  // convenience flows
  async setup(members = 3, pool = 0) {
    this.user('owner', OWNER_EMAIL); await this.call('owner', 'claim_owner', 'Owner', 'owner@upi', '9000000000');
    for (let i = 0; i < members; i++) await this.join('m' + i, String(9100000000 + i));
    if (pool) await this.call('owner', 'owner_cash', 'topup', pool);
  }
  async join(name, mob) { this.user(name); const code = await this.call('owner', 'create_invite'); await this.call(name, 'join_app', code, name.toUpperCase(), name + '@upi', mob); }
  async sign(who, lid) { await this.call(who, 'sign_loan', lid, AGREEMENT, sha(AGREEMENT)); }
  async status(lid) { return (await M.Loan.findById(lid).lean()).status; }
  outp(lid) { return C.outP(lid); }
  latedue(lid) { return C.lateDue(lid); }
  async lastRep(lid) { return (await M.Repayment.findOne({ loan_id: lid }).sort({ _id: -1 }).lean())._id; }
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
  async member() { return M.Profile.findOne({ role: 'member' }).lean(); }

  // invariants checked at the end of every simulation
  async invariants() {
    const bad = [];
    const pool = await C.poolBal(), rev = await C.revBal(), free = await C.freePool();
    if (pool < 0) bad.push('pool balance negative');
    if (rev < 0) bad.push('revenue negative');
    if (free < 0) bad.push(`free pool negative (${free})`);
    const loans = await M.Loan.find().lean();
    let neg = 0, closedOwing = 0, paidOpen = 0, defPaid = 0, wrongFee = 0;
    const feeChanged = await M.Audit.exists({ action: 'update_setting' });
    const live = {};
    for (const l of loans) {
      const op = await C.outP(l._id), ld = await C.lateDue(l._id);
      if (op < 0) neg++;
      if (l.status === 'closed' && (op !== 0 || ld !== 0)) closedOwing++;
      if (M.REPAYABLE.includes(l.status) && op === 0 && ld === 0) paidOpen++;
      if (l.status === 'defaulted' && op === 0) defPaid++;
      if (l.disbursal_fee < 0 || l.disbursal_fee > l.principal || (l.disbursal_fee !== Math.round(l.principal * 500 / 10000) && !feeChanged)) wrongFee++;
      if (M.LIVE.includes(l.status)) live[l.member_id] = (live[l.member_id] || 0) + 1;
    }
    if (neg) bad.push(`${neg} loan(s) with NEGATIVE outstanding principal (over-repaid)`);
    if (closedOwing) bad.push(`${closedOwing} closed loan(s) still owing`);
    if (paidOpen) bad.push(`${paidOpen} loan(s) fully paid but NOT closed`);
    if (defPaid) bad.push(`${defPaid} loan(s) defaulted although principal fully repaid`);
    if (wrongFee) bad.push(`${wrongFee} loan(s) with wrong processing fee`);
    const multi = Object.values(live).filter(n => n > 1).length;
    if (multi) bad.push(`${multi} member(s) with more than one live loan`);
    if (await M.LateFee.exists({ amount: { $lte: 0 } })) bad.push('zero-amount late fee row(s)');
    const led = await M.Ledger.find().lean();
    const reps = await M.Repayment.find({ status: 'confirmed' }).lean();
    const paidOut = loans.filter(l => l.disbursed_at);
    const s = a => a.reduce((x, y) => x + y, 0);
    const expPool = s(led.filter(e => ['topup', 'withdrawal'].includes(e.entry_type) || (e.entry_type === 'revenue_to_pool' && e.account === 'pool')).map(e => e.amount))
      - s(paidOut.map(l => l.principal)) + s(reps.map(r => r.principal_paid));
    if (expPool !== pool) bad.push(`pool ledger mismatch ${pool} vs ${expPool}`);
    const expRev = s(paidOut.map(l => l.disbursal_fee)) + s(reps.map(r => r.fee + r.late_fee_paid))
      - s(led.filter(e => e.entry_type === 'revenue_to_pool' && e.account === 'pool').map(e => e.amount));
    if (expRev !== rev) bad.push(`revenue ledger mismatch ${rev} vs ${expRev}`);
    return bad;
  }
}

// ------------------------------------------------------------------ scenarios
const SC = [];
const sc = (name, f) => SC.push([name, f]);
function assert(c, m) { if (!c) throw new AssertionError(m || 'assertion failed'); }
class AssertionError extends Error {}
async function expectErr(w, part, who, fn, ...a) {
  try { await w.call(who, fn, ...a); } catch (e) {
    if (!(e instanceof Err)) throw e;
    assert(e.message.toLowerCase().includes(part.toLowerCase()), `expected "${part}", got "${e.message}"`); return e.message;
  }
  throw new AssertionError(`${fn}(${a.join(',')}) should fail with "${part}" but succeeded`);
}
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const E6 = 10 ** 6, E7 = 10 ** 7;

sc('owner claims with configured email', async w => { await w.setup(0); assert((await M.Profile.findOne().lean()).role === 'owner'); });
sc('non-owner email cannot claim owner', async w => { w.user('x'); await expectErr(w, 'not the owner', 'x', 'claim_owner', 'X', 'x@upi', '9123456789'); });
sc('second owner claim refused', async w => { await w.setup(0); w.user('x', OWNER_EMAIL.toUpperCase()); await expectErr(w, 'Owner already exists', 'x', 'claim_owner', 'X', 'x@u', '9123456780'); });
sc('member joins with invite code', async w => { await w.setup(1); assert((await w.member()).current_limit === 100000); });
sc('invite code is single-use', async w => {
  await w.setup(0); const code = await w.call('owner', 'create_invite'); w.user('a'); w.user('b');
  await w.call('a', 'join_app', code, 'A', 'a@u', '9111111111'); await expectErr(w, 'Invalid or expired', 'b', 'join_app', code, 'B', 'b@u', '9222222222');
});
sc('invite code case/space-insensitive', async w => { await w.setup(0); const c = await w.call('owner', 'create_invite'); w.user('a'); await w.call('a', 'join_app', '  ' + c.toLowerCase() + ' ', 'A', 'a@u', '9111111111'); });
sc('expired invite refused', async w => {
  await w.setup(0); const c = await w.call('owner', 'create_invite'); await M.Invite.updateMany({}, { expires_at: new Date(Date.now() - 1000) }); w.user('a');
  await expectErr(w, 'Invalid or expired', 'a', 'join_app', c, 'A', 'a@u', '9111111111');
});
sc('bogus invite code refused', async w => { await w.setup(0); w.user('a'); await expectErr(w, 'Invalid or expired', 'a', 'join_app', 'NOPE', 'A', 'a@u', '9111111111'); });
sc('duplicate mobile refused', async w => { await w.setup(1); const c = await w.call('owner', 'create_invite'); w.user('z'); await expectErr(w, 'already registered', 'z', 'join_app', c, 'Z', 'z@u', '9100000000'); });
sc('invalid mobile refused (5xxxxx, 9 digits, letters)', async w => {
  await w.setup(0); w.user('a');
  for (const m of ['5123456789', '912345678', '91234567890', 'abcdefghij', null]) { const c = await w.call('owner', 'create_invite'); await expectErr(w, 'valid 10 digit', 'a', 'join_app', c, 'A', 'a@u', m); }
});
sc('owner email cannot join as member', async w => { w.user('owner', OWNER_EMAIL); await w.call('owner', 'claim_owner', 'O', 'o@u', '9000000000'); w.user('o2', OWNER_EMAIL); await expectErr(w, 'owner setup', 'o2', 'join_app', 'X', 'n', 'u', '9111111111'); });
sc('already-joined member cannot join again', async w => { await w.setup(1); const c = await w.call('owner', 'create_invite'); await expectErr(w, 'Already joined', 'm0', 'join_app', c, 'A', 'a', '9333333333'); });
sc('set_my_mobile only when missing', async w => { await w.setup(1); await expectErr(w, 'already set', 'm0', 'set_my_mobile', '9444444444'); });
sc('signed-out caller cannot call actions', async w => { await w.setup(1, E6); await expectErr(w, 'sign in', null, 'request_loan', 50000); await expectErr(w, 'sign in', null, 'join_app', 'X', 'A', 'a@u', '9111111111'); });
sc('member cannot call owner-only functions', async w => {
  await w.setup(1, E6); const m0 = await w.id('m0');
  for (const [fn, a] of [['approve_loan', [1]], ['mark_paid', [1, 'x']], ['owner_cash', ['topup', 100]], ['set_limit', [m0, 1e9]], ['set_status', [m0, 'active']],
    ['create_invite', []], ['fund_summary', []], ['confirm_repayment', [1]], ['daily_job', []], ['update_setting', ['fee_rate_bps', 0]], ['run_queue', []]])
    await expectErr(w, 'Owner only', 'm0', fn, ...a);
});
sc('member sees only own loans/profile', async w => {
  await w.setup(2, E6); await w.fullLoan('m0', 50000); await w.fullLoan('m1', 50000);
  const d = await w.state('m0'); assert(d.loans.length === 1 && d.pr.length === 1 && !d.led && !d.au && !d.fs && !d.iv, 'member saw other data');
  assert(!d.pr[0].google_sub, 'google_sub leaked'); assert((await w.state('owner')).loans.length === 2);
});
sc('owner cannot request a loan', async w => { await w.setup(0, E6); await expectErr(w, 'Members only', 'owner', 'request_loan', 50000); });
sc('below minimum loan refused', async w => { await w.setup(1, E6); await expectErr(w, 'Minimum loan', 'm0', 'request_loan', 49999); });
sc('above limit refused', async w => { await w.setup(1, E6); await expectErr(w, 'Above your limit', 'm0', 'request_loan', 100001); });
sc('zero / negative / fractional / text amount refused', async w => {
  await w.setup(1, E6); for (const a of [0, -500, 50000.5, 'abc', null]) await expectErr(w, 'Minimum', 'm0', 'request_loan', a);
});
sc('auto-approve at exactly 50% of limit', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50000); assert(await w.status(lid) === 'awaiting_signature'); });
sc('above 50% needs owner approval', async w => { await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 50001); assert(await w.status(lid) === 'pending_owner_approval'); });
sc('one live loan per member', async w => { await w.setup(1, E6); await w.call('m0', 'request_loan', 50000); await expectErr(w, 'already have', 'm0', 'request_loan', 50000); });
sc('suspended member cannot borrow', async w => { await w.setup(1, E6); await w.call('owner', 'set_status', await w.id('m0'), 'suspended'); await expectErr(w, 'suspended', 'm0', 'request_loan', 50000); });
sc('blocked member cannot borrow', async w => { await w.setup(1, E6); await w.call('owner', 'set_status', await w.id('m0'), 'blocked'); await expectErr(w, 'blocked', 'm0', 'request_loan', 50000); });
sc('invalid status value refused', async w => { await w.setup(1); await expectErr(w, 'Invalid status', 'owner', 'set_status', await w.id('m0'), 'god'); });
sc('5% processing fee: ₹1000 -> fee ₹50', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000); assert((await M.Loan.findById(lid)).disbursal_fee === 5000); });
sc('fee rounding on odd paise (₹500.01)', async w => { await w.setup(1, E6); const lid = await w.fullLoan('m0', 50001); assert((await M.Loan.findById(lid)).disbursal_fee === 2500); });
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
  await w.setup(1); const lid = await w.call('m0', 'request_loan', 50000); await M.Loan.updateMany({}, { queue_expires_at: new Date(Date.now() - 1000) }); await w.daily();
  assert(await w.status(lid) === 'expired');
});
sc('repayment frees pool for queued loan', async w => {
  await w.setup(2, 100000); const a = await w.fullLoan('m0', 100000); const b = await w.call('m1', 'request_loan', 50000); assert(await w.status(b) === 'queued');
  await w.repay('m0', a); assert(await w.status(b) === 'awaiting_signature');
});
sc('withdraw more than free pool refused', async w => { await w.setup(1, 100000); await w.call('m0', 'request_loan', 50000); await expectErr(w, 'Not enough free pool', 'owner', 'owner_cash', 'withdrawal', 50001); });
sc('withdraw exact free pool ok', async w => { await w.setup(1, 100000); await w.call('owner', 'owner_cash', 'withdrawal', 100000); assert(await C.poolBal() === 0); });
sc('revenue_to_pool limited by revenue', async w => {
  await w.setup(1, E6); await w.fullLoan('m0', 100000); await w.call('owner', 'owner_cash', 'revenue_to_pool', 5000);
  await expectErr(w, 'Not enough revenue', 'owner', 'owner_cash', 'revenue_to_pool', 1);
});
sc('unknown cash kind / negative amount refused', async w => { await w.setup(0); await expectErr(w, 'Unknown kind', 'owner', 'owner_cash', 'steal', 1); await expectErr(w, 'Enter an amount', 'owner', 'owner_cash', 'topup', -1); });
sc('ledger is insert-only', async w => {
  await w.setup(0, 1000);
  for (const f of [() => M.Ledger.updateMany({}, { amount: 999999 }), () => M.Ledger.deleteMany({}), () => M.Ledger.findOneAndUpdate({}, { amount: 1 })]) {
    let ok = false; try { await f(); } catch (e) { ok = /insert-only/.test(e.message); } assert(ok, 'ledger change allowed');
  }
  assert(await C.poolBal() === 1000);
});
sc('owner limit override + history', async w => { await w.setup(1); await w.call('owner', 'set_limit', await w.id('m0'), 500000); assert(await M.LimitHistory.countDocuments() === 1); });
sc('set_limit zero refused', async w => { await w.setup(1); await expectErr(w, 'Invalid', 'owner', 'set_limit', await w.id('m0'), 0); });
sc('due-soon reminders at 3 and 1 day, once per day', async w => {
  await w.setup(1, E6); await w.fullLoan('m0', 50000);
  await M.Loan.updateMany({}, { due_date: clock.addDays(clock.today(), 3) }); await w.daily(); await w.daily();
  await M.Loan.updateMany({}, { due_date: clock.addDays(clock.today(), 1) }); await w.daily(); await w.daily();
  assert(await M.Notification.countDocuments({ title: 'Due soon' }) === 2);
});
sc('overdue after due date, no fee during grace', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000);
  for (const d of range(31, 38)) { w.days = d; await w.daily(); }
  assert(await w.status(lid) === 'overdue' && await w.latedue(lid) === 0);
});
sc('late fee 0.4%/day after grace, idempotent', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const d of range(31, 41)) { w.days = d; await w.daily(); await w.daily(); }
  assert(await w.latedue(lid) === 3 * 400, String(await w.latedue(lid)));
});
sc('default after grace+30 days suspends member', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const d of range(31, 70)) { w.days = d; await w.daily(); }
  assert(await w.status(lid) === 'defaulted' && (await w.member()).status === 'suspended'); assert(await w.latedue(lid) === 30 * 400);
});
sc('late repayment with fees closes loan, no limit raise', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const d of range(31, 41)) { w.days = d; await w.daily(); }
  await w.repay('m0', lid); assert(await w.status(lid) === 'closed' && (await w.member()).current_limit === 100000);
});
sc('defaulted loan can still be repaid & closed', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const d of range(31, 70)) { w.days = d; await w.daily(); }
  await w.repay('m0', lid); assert(await w.status(lid) === 'closed');
});
sc('late fee added between submit and confirm', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const d of range(31, 39)) { w.days = d; await w.daily(); }
  await w.call('m0', 'submit_repayment', lid, await w.outp(lid), 'x'); w.days = 39; await w.daily();
  await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  await w.call('m0', 'submit_repayment', lid, 0, 'y'); await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  assert(await w.status(lid) === 'closed', `loan stuck in ${await w.status(lid)}`);
});
sc('fully-paid-principal loan does not default', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const d of range(31, 39)) { w.days = d; await w.daily(); }
  await w.call('m0', 'submit_repayment', lid, await w.outp(lid), 'x'); w.days = 39; await w.daily(); await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  for (const d of range(40, 80)) { w.days = d; await w.daily(); }
  assert((await w.member()).status === 'active', `member suspended and loan ${await w.status(lid)} although principal was fully repaid`);
});
sc('unsigned loan does not hold the pool forever', async w => {
  await w.setup(2, 50000); const a = await w.call('m0', 'request_loan', 50000); await w.call('m1', 'request_loan', 50000);
  for (const d of range(1, 40)) { w.days = d; await w.daily(); }
  assert(await w.status(a) !== 'awaiting_signature', 'awaiting_signature never expired');
});
sc("owner cannot approve a blocked member's pending loan", async w => {
  await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 60000); await w.call('owner', 'set_status', await w.id('m0'), 'blocked');
  await expectErr(w, 'blocked', 'owner', 'approve_loan', lid);
});
sc('concurrent double repayment submit (race)', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  await Promise.allSettled([0, 1].map(i => w.call('m0', 'submit_repayment', lid, 100000, 'u' + i)));
  assert(await M.Repayment.countDocuments({ status: 'pending' }) === 1, 'both submits accepted');
  for (const r of await M.Repayment.find({ status: 'pending' }).lean()) await w.call('owner', 'confirm_repayment', r._id).catch(() => {});
  assert(await w.outp(lid) >= 0, `outstanding principal = ${await w.outp(lid)}`);
});
sc('concurrent loan requests from same member (race)', async w => {
  await w.setup(1, E6);
  const res = await Promise.allSettled(range(0, 5).map(() => w.call('m0', 'request_loan', 50000)));
  assert(await M.Loan.countDocuments() === 1, JSON.stringify(res.map(r => r.status)));
});
sc('concurrent approvals cannot over-commit pool', async w => {
  await w.setup(3, 120000); const ids = []; for (const i of range(0, 3)) ids.push(await w.call('m' + i, 'request_loan', 60000 + i));
  await Promise.allSettled(ids.map(l => w.call('owner', 'approve_loan', l)));
  assert(await C.freePool() >= 0);
  assert(await M.Loan.countDocuments({ status: 'awaiting_signature' }) === 1 && await M.Loan.countDocuments({ status: 'queued' }) === 2);
});
sc('limit growth capped by pool ceiling', async w => {
  await w.setup(4, 400000); const lid = await w.fullLoan('m0', 100000); await w.repay('m0', lid);
  assert((await M.Profile.findById(await w.id('m0')).lean()).current_limit === 100000);
});
sc('mark_paid with empty/huge UTR', async w => {
  await w.setup(2, E6); const a = await w.call('m0', 'request_loan', 50000); await w.sign('m0', a); await w.call('owner', 'mark_paid', a, '');
  const b = await w.call('m1', 'request_loan', 50000); await w.sign('m1', b); await w.call('owner', 'mark_paid', b, 'X'.repeat(5000));
  assert((await M.Loan.findById(b).lean()).disbursal_utr.length === 100);
});
sc('XSS-ish names stored as plain text', async w => {
  await w.setup(0); const c = await w.call('owner', 'create_invite'); w.user('h');
  await w.call('h', 'join_app', c, '<img src=x onerror=alert(1)>', '"><script>', '9555555555');
  assert((await w.member()).full_name.startsWith('<img'));
});
sc('NoSQL-injection-looking inputs are harmless', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000);
  await w.call('m0', 'submit_repayment', lid, 100, { $gt: '' });
  await expectErr(w, 'No repayable', 'm0', 'submit_repayment', { $ne: null }, 100, 'x');
  await expectErr(w, 'Invalid', 'owner', 'set_limit', { $ne: null }, 100);
  await expectErr(w, 'Invalid or expired', 'm0', 'join_app', { $ne: null }, 'A', 'a', '9666666666').catch(() => {});
  assert(await M.Loan.countDocuments() === 1 && (await M.Repayment.findOne().lean()).utr === '[object Object]');
});
sc('fund_summary numbers consistent', async w => {
  await w.setup(2, E6); const a = await w.fullLoan('m0', 100000); await w.repay('m0', a, 40000);
  const fs = await w.call('owner', 'fund_summary'); assert(fs.pool === E6 - 60000 && fs.outstanding === 60000 && fs.revenue === 5000, JSON.stringify(fs));
});
sc('owner_info exposes only name + UPI', async w => { await w.setup(1); assert(Object.keys(await w.call('m0', 'owner_info')).sort().join() === 'name,upi_id'); });
sc('member can repay while suspended', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 50000); await w.call('owner', 'set_status', await w.id('m0'), 'suspended'); await w.repay('m0', lid);
  assert(await w.status(lid) === 'closed');
});
sc('daily job by member refused, by owner ok, cron needs secret', async w => {
  await w.setup(1); await expectErr(w, 'Owner only', 'm0', 'daily_job'); await w.call('owner', 'daily_job');
  const r = await fetch(BASE + '/api/cron/daily', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer wrong-secret-0123456789abcd' }, body: '{}' });
  assert(r.status === 401);
});
sc('closing on due date counts as on time', async w => {
  await w.setup(1, E7); const lid = await w.fullLoan('m0', 100000); w.days = 30; await w.daily(); await w.repay('m0', lid);
  assert((await M.Loan.findById(lid).lean()).closed_on_time === true);
});
sc('repay one day late: not on time', async w => {
  await w.setup(1, E7); const lid = await w.fullLoan('m0', 100000); w.days = 31; await w.daily(); await w.repay('m0', lid);
  assert((await M.Loan.findById(lid).lean()).closed_on_time === false);
});
sc('internal helpers are not reachable (_after_approval, _notify, _audit)', async w => {
  await w.setup(1, E6); const lid = await w.call('m0', 'request_loan', 60000);
  for (const [fn, a] of [['_after_approval', [lid]], ['_notify', ['x', 'Fake', 'x']], ['_audit', ['x', 'y', 'z', '{}']], ['constructor', []], ['__proto__', []], ['toString', []]])
    await expectErr(w, 'unknown action', 'm0', fn, ...a);
  assert(await w.status(lid) === 'pending_owner_approval');
});
sc('late-fee-only repayment closes the loan', async w => {
  await w.setup(1, E6); const lid = await w.fullLoan('m0', 100000);
  for (const d of range(31, 39)) { w.days = d; await w.daily(); }
  await w.call('m0', 'submit_repayment', lid, await w.outp(lid), 'x'); w.days = 39; await w.daily(); await w.call('owner', 'confirm_repayment', await w.lastRep(lid));
  assert(await w.outp(lid) === 0 && await w.latedue(lid) === 400);
  await expectErr(w, 'between', 'm0', 'submit_repayment', lid, 1, 'y'); await w.repay('m0', lid, 0); assert(await w.status(lid) === 'closed');
});
sc('member cancels unsigned loan, pool goes to next in queue', async w => {
  await w.setup(2, 50000); const a = await w.call('m0', 'request_loan', 50000); const b = await w.call('m1', 'request_loan', 50000); assert(await w.status(b) === 'queued');
  await w.call('m0', 'cancel_loan', a); assert(await w.status(b) === 'awaiting_signature');
});
sc('unsigned loan expires after 7 days', async w => {
  await w.setup(1, 50000); const a = await w.call('m0', 'request_loan', 50000); await M.Loan.updateMany({}, { ready_at: new Date(Date.now() - 8 * 86400000) }); await w.daily();
  assert(await w.status(a) === 'expired' && await C.freePool() === 50000);
});
sc('owner cancels a signed loan before paying it out', async w => { await w.setup(1, E6); const a = await w.call('m0', 'request_loan', 50000); await w.sign('m0', a); await w.call('owner', 'reject_loan', a); assert(await w.status(a) === 'rejected'); });
sc('owner cannot pay out to a blocked member', async w => {
  await w.setup(1, E6); const a = await w.call('m0', 'request_loan', 50000); await w.sign('m0', a); await w.call('owner', 'set_status', await w.id('m0'), 'blocked');
  await expectErr(w, 'blocked', 'owner', 'mark_paid', a, 'U');
});
sc('queued loan of suspended member is skipped by queue', async w => {
  await w.setup(2); const a = await w.call('m0', 'request_loan', 50000); const b = await w.call('m1', 'request_loan', 50000);
  await w.call('owner', 'set_status', await w.id('m0'), 'suspended'); await w.call('owner', 'owner_cash', 'topup', 50000);
  assert(await w.status(a) === 'queued' && await w.status(b) === 'awaiting_signature');
});
sc('owner changes a rule; audit logged; new loans use it', async w => {
  await w.setup(1, E6); await w.call('owner', 'update_setting', 'fee_rate_bps', 300);
  assert((await M.Setting.findById('fee_rate_bps').lean()).value === 300 && await M.Audit.countDocuments({ action: 'update_setting' }) === 1);
  const lid = await w.fullLoan('m0', 100000); assert((await M.Loan.findById(lid).lean()).disbursal_fee === 3000);
  await w.call('owner', 'update_setting', 'fee_rate_bps', 500);
});
sc('unknown setting key refused', async w => { await w.setup(1); await expectErr(w, 'Unknown setting', 'owner', 'update_setting', 'owner_email', 1); });
sc('out-of-range rule values refused', async w => {
  await w.setup(0);
  for (const [k, v, e] of [['fee_rate_bps', 5000, 'more than 20%'], ['auto_approve_pct', 101, '100%'], ['term_days', 0, '1 and 365'], ['min_loan', -1, '0 or more']])
    await expectErr(w, e, 'owner', 'update_setting', k, v);
});
sc('cross-site and non-JSON writes refused; bad cookie is signed out', async w => {
  await w.setup(1, E6);
  let r = await fetch(BASE + '/api/rpc/request_loan', { method: 'POST', headers: { cookie: w.users.m0.cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: 'amt=50000' });
  assert(r.status === 415, 'form post allowed ' + r.status);
  r = await fetch(BASE + '/api/rpc/request_loan', { method: 'POST', headers: { cookie: w.users.m0.cookie, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"amt":50000}' });
  assert(r.status === 403, 'cross-site allowed ' + r.status);
  r = await fetch(BASE + '/api/state', { headers: { cookie: auth.COOKIE + '=' + w.users.m0.cookie.split('=')[1].slice(0, -3) + 'abc' } });
  assert(r.status === 401, 'tampered cookie accepted');
  assert(await M.Loan.countDocuments() === 0);
});

// -------- randomized whole-system runs; fill up to 100 simulations
function rng(seed) { let a = seed >>> 0; const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { random: f, int: (lo, hi) => lo + Math.floor(f() * (hi - lo + 1)), choice: a2 => a2[Math.floor(f() * a2.length)] }; }
function fuzz(seed) {
  return async w => {
    const r = rng(seed); const nm = r.int(2, 8); await w.setup(nm, r.choice([0, 50000, 300000, E6, E7]));
    const ids = {}; for (let i = 0; i < nm; i++) ids['m' + i] = await w.id('m' + i);
    const steps = r.int(60, 160);
    for (let step = 0; step < steps; step++) {
      const who = 'm' + Math.floor(r.random() * nm), uid = ids[who];
      const live = await M.Loan.find({ member_id: uid, status: { $nin: ['closed', 'rejected', 'cancelled', 'expired'] } }).lean();
      const a = r.choice(['req', 'day', 'cash', 'limit', 'status', 'own', 'own', 'own']);
      try {
        if (a === 'req' && !live.length) await w.call(who, 'request_loan', r.choice([50000, 50001, 75000, 99999, 100000, r.int(40000, 400000)]));
        else if (a === 'day') { w.days += r.choice([1, 1, 1, 3, 7]); await w.daily(); }
        else if (a === 'cash') await w.call('owner', 'owner_cash', r.choice(['topup', 'withdrawal', 'revenue_to_pool']), r.int(1, 300000));
        else if (a === 'limit') await w.call('owner', 'set_limit', uid, r.choice([50000, 100000, 300000]));
        else if (a === 'status') await w.call('owner', 'set_status', uid, r.choice(['active', 'active', 'active', 'active', 'suspended', 'blocked']));
        else if (a === 'own' && live.length) {
          const { _id: lid, status: st } = live[0];
          if (st === 'pending_owner_approval') await w.call('owner', r.choice(['approve_loan', 'approve_loan', 'reject_loan']), lid);
          else if (st === 'queued') {
            if (r.random() < .3) await w.call(r.choice([who, 'owner']), r.choice(['cancel_loan', 'queue_move']), lid, -1);
            else await w.call('owner', 'run_queue');
          } else if (st === 'awaiting_signature') await w.sign(who, lid);
          else if (st === 'awaiting_payout') await w.call('owner', 'mark_paid', lid, 'U' + lid);
          else {
            const pend = await M.Repayment.findOne({ loan_id: lid, status: 'pending' }).lean();
            if (pend) await w.call('owner', r.choice(['confirm_repayment', 'confirm_repayment', 'confirm_repayment', 'confirm_repayment', 'reject_repayment']), pend._id);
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
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27027/emerger_sim?replicaSet=rs0&directConnection=true';
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  const srv = createApp({ clientDir: '/nonexistent', limits: false }).listen(0);
  BASE = 'http://127.0.0.1:' + srv.address().port;
  const only = process.argv[2] ? new RegExp(process.argv[2], 'i') : null;
  const res = [];
  let i = 0;
  for (const [name, f] of SC.slice(0, 100)) {
    i++;
    if (only && !only.test(name)) continue;
    await mongoose.connection.dropDatabase(); await M.init();
    const w = new World(); let st, why = '';
    try { await f(w); const bad = await w.invariants(); st = bad.length ? 'FAIL' : 'PASS'; why = bad.join('; '); }
    catch (e) { st = e instanceof AssertionError ? 'FAIL' : 'ERROR'; why = (e instanceof AssertionError ? '' : e.constructor.name + ': ') + e.message.split('\n')[0]; }
    res.push([i, name, st, why]);
    console.log(`${String(i).padStart(3)} ${st.padEnd(5)} ${name}` + (why ? `\n      -> ${why}` : ''));
  }
  clock.setOffsetDays(0);
  const n = s => res.filter(r => r[2] === s).length;
  console.log(`\nTOTAL ${res.length} PASS ${n('PASS')} FAIL ${n('FAIL')} ERROR ${n('ERROR')}`);
  srv.close(); await mongoose.disconnect();
  process.exit(n('PASS') === res.length ? 0 : 1);
})();
