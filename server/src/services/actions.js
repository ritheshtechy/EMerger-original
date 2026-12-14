// Every action a user can take. Ported 1:1 from the Postgres functions (schema_v1 + all migrations),
// including the fixes in migration_fixes_v2 and migration_settings. Each runs in one serialised transaction.
//
// ctx = { me: profile|null, sub, email, system }   (system = the scheduled daily job)
const crypto = require('crypto');
const M = require('../models');
const C = require('./core');
const clock = require('../lib/clock');
const { inr, roundHalf, isPaise } = require('../lib/money');
const { fail } = require('../lib/errors');

const OWNER_EMAIL = () => String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
const isOwnerEmail = ctx => !!ctx.email && !!OWNER_EMAIL() && ctx.email.toLowerCase() === OWNER_EMAIL();
const needUser = ctx => { if (!ctx.sub) fail('Please sign in', 401); };
const needOwner = ctx => { if (!ctx.me || ctx.me.role !== 'owner') fail('Owner only', 403); };
const str = (v, max = 200) => (v == null ? '' : String(v)).trim().slice(0, max);
const num = v => (typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN));
const amount = v => { const n = num(v); return isPaise(n) ? n : NaN; };
const rowId = v => { const n = num(v); return Number.isSafeInteger(n) && n > 0 ? n : -1; }; // -1 matches nothing

async function chkMobile(mob, selfId, s) {
  if (mob == null || !/^[6-9][0-9]{9}$/.test(String(mob))) fail('Enter a valid 10 digit mobile number');
  if (await M.Profile.exists({ mobile: String(mob), _id: { $ne: selfId } }).session(s)) fail('This mobile number is already registered');
}
const lockedProfile = async (id, s) => M.Profile.findById(id).session(s).lean();

// ---------- loan lifecycle helpers
async function afterApproval(lid, s) {
  const l = await M.Loan.findById(lid).session(s).lean();
  const days = await C.cfg('queue_expiry_days', s);
  if (await C.freePool(s) >= l.principal) {
    await M.Loan.updateOne({ _id: lid }, { status: 'awaiting_signature', ready_at: clock.now() }, { session: s });
    await C.notify(l.member_id, 'Ready to sign', `Your loan of ${inr(l.principal)} is ready to sign within ${days} days.`, s);
  } else {
    const top = await M.Loan.findOne({ queue_position: { $ne: null } }).sort({ queue_position: -1 }).session(s).lean();
    await M.Loan.updateOne({ _id: lid }, {
      status: 'queued', queue_position: (top?.queue_position || 0) + 1,
      queue_expires_at: new Date(clock.now().getTime() + days * 86400000),
    }, { session: s });
    await C.notify(l.member_id, 'Request queued', `The pool is short. Your request is queued for ${days} days.`, s);
  }
}
async function runQueue(s) {
  const queued = await M.Loan.find({ status: 'queued' }).sort({ queue_position: 1 }).session(s).lean();
  for (const l of queued) {
    const p = await lockedProfile(l.member_id, s);
    if (!p || p.status !== 'active') continue;
    if (await C.freePool(s) >= l.principal) {
      await M.Loan.updateOne({ _id: l._id }, { status: 'awaiting_signature', ready_at: clock.now() }, { session: s });
      await C.notify(l.member_id, 'Ready to sign', `Funds are free. Your loan of ${inr(l.principal)} is ready to sign.`, s);
    }
  }
}

const A = {};

// ---------- read-only helpers the client calls
A.is_owner_email = async ctx => isOwnerEmail(ctx);
A.owner_info = async (ctx, _a, s) => {
  needUser(ctx);
  const o = await M.Profile.findOne({ role: 'owner' }).session(s).lean();
  return o ? { name: o.full_name, upi_id: o.upi_id } : null;
};
A.fund_summary = async (ctx, _a, s) => {
  needOwner(ctx);
  return {
    pool: await C.poolBal(s), free: await C.freePool(s), revenue: await C.revBal(s), ceiling: await C.ceilingLimit(s),
    outstanding: await C.outstandingAll(s),
    fees: await C.sum(M.Ledger, { entry_type: { $in: ['disbursal_fee', 'repayment_fee'] } }, 'amount', s),
    late_fees: await C.sum(M.Ledger, { entry_type: 'late_fee' }, 'amount', s),
  };
};

// ---------- onboarding
A.claim_owner = async (ctx, { nm, upi, mob }, s) => {
  needUser(ctx);
  if (await M.Profile.exists({ role: 'owner' }).session(s)) fail('Owner already exists');
  if (!isOwnerEmail(ctx)) fail('This Google account is not the owner account');
  await chkMobile(mob, null, s);
  nm = str(nm, 120); upi = str(upi, 120);
  if (!nm || !upi) fail('Enter your name and UPI ID');
  await M.Profile.create([{ _id: crypto.randomUUID(), google_sub: ctx.sub, full_name: nm, email: ctx.email, upi_id: upi, role: 'owner', current_limit: 0, mobile: String(mob) }], { session: s });
};
A.create_invite = async (ctx, _a, s) => {
  needOwner(ctx);
  const code = crypto.randomBytes(6).toString('hex').toUpperCase();
  await M.Invite.create([{ _id: code, created_by: ctx.me._id }], { session: s });
  return code;
};
A.join_app = async (ctx, { ic, nm, upi, mob }, s) => {
  needUser(ctx);
  if (await M.Profile.exists({ google_sub: ctx.sub }).session(s)) fail('Already joined');
  if (isOwnerEmail(ctx)) fail('Use the owner setup for this account');
  await chkMobile(mob, null, s);
  const v = await M.Invite.findById(str(ic, 40).toUpperCase()).session(s).lean();
  if (!v || v.status !== 'open' || v.expires_at < clock.now()) fail('Invalid or expired invite code');
  nm = str(nm, 120); upi = str(upi, 120);
  if (!nm || !upi) fail('Enter your name and UPI ID');
  const id = crypto.randomUUID();
  await M.Profile.create([{ _id: id, google_sub: ctx.sub, full_name: nm, email: ctx.email, upi_id: upi, current_limit: await C.cfg('start_limit', s), mobile: String(mob) }], { session: s });
  await M.Invite.updateOne({ _id: v._id }, { status: 'used', used_by: id }, { session: s });
  await C.notify(await C.ownerId(s), 'New member', nm + ' joined', s);
};
A.set_my_mobile = async (ctx, { mob }, s) => {
  needUser(ctx);
  const p = ctx.me && await lockedProfile(ctx.me._id, s);
  if (!p || p.mobile) fail('Mobile number already set');
  await chkMobile(mob, p._id, s);
  await M.Profile.updateOne({ _id: p._id }, { mobile: String(mob) }, { session: s });
};

// ---------- loans
A.request_loan = async (ctx, { amt }, s) => {
  needUser(ctx);
  const m = ctx.me && await lockedProfile(ctx.me._id, s);
  if (!m || m.role !== 'member') fail('Members only');
  if (m.status !== 'active') fail('Your account is ' + m.status);
  if (await M.Loan.exists({ member_id: m._id, status: { $in: M.LIVE } }).session(s)) fail('You already have an active loan or request');
  amt = amount(amt);
  const min = await C.cfg('min_loan', s);
  if (!(amt >= min)) fail('Minimum loan is ' + inr(min));
  if (amt > m.current_limit) fail('Above your limit of ' + inr(m.current_limit));
  const auto = amt * 100 <= m.current_limit * await C.cfg('auto_approve_pct', s);
  const l = await C.insert(M.Loan, 'loans', {
    member_id: m._id, principal: amt, disbursal_fee: roundHalf(amt * await C.cfg('fee_rate_bps', s) / 10000),
    status: 'pending_owner_approval', auto_approved: auto,
  }, s);
  if (auto) await afterApproval(l._id, s);
  else await C.notify(await C.ownerId(s), 'Approval needed', `${m.full_name} requested ${inr(amt)}`, s);
  return l._id;
};
A.approve_loan = async (ctx, { lid }, s) => {
  needOwner(ctx);
  const l = await M.Loan.findOne({ _id: rowId(lid), status: 'pending_owner_approval' }).session(s).lean();
  if (!l) fail('Not awaiting approval');
  const p = await lockedProfile(l.member_id, s);
  if (p.status !== 'active') fail(`Member account is ${p.status}, reject the request instead`);
  await C.audit(ctx.me._id, 'approve_loan', 'loans', l._id, {}, s);
  await afterApproval(l._id, s);
};
A.reject_loan = async (ctx, { lid }, s) => {
  needOwner(ctx);
  const l = await M.Loan.findOneAndUpdate({ _id: rowId(lid), status: { $in: ['pending_owner_approval', 'queued', 'awaiting_signature', 'awaiting_payout'] } }, { status: 'rejected' }, { session: s }).lean();
  if (!l) fail('Cannot reject');
  await C.audit(ctx.me._id, 'reject_loan', 'loans', l._id, {}, s);
  await C.notify(l.member_id, 'Request rejected', 'Your loan request was rejected.', s);
  await runQueue(s);
};
A.cancel_loan = async (ctx, { lid }, s) => {
  needUser(ctx);
  const l = ctx.me && await M.Loan.findOneAndUpdate({ _id: rowId(lid), member_id: ctx.me._id, status: { $in: ['pending_owner_approval', 'queued', 'awaiting_signature'] } }, { status: 'cancelled' }, { session: s }).lean();
  if (!l) fail('Cannot cancel');
  await runQueue(s);
};
A.sign_loan = async (ctx, { lid, txt, h }, s) => {
  needUser(ctx);
  if (typeof txt !== 'string' || txt.length < 300 || txt.length > 20000) fail('Agreement text is missing');
  if (typeof h !== 'string' || h !== crypto.createHash('sha256').update(txt, 'utf8').digest('hex')) fail('Agreement fingerprint does not match');
  const l = ctx.me && await M.Loan.findOneAndUpdate({ _id: rowId(lid), member_id: ctx.me._id, status: 'awaiting_signature' },
    { status: 'awaiting_payout', signed_at: clock.now(), signed_name: ctx.me.full_name, agreement_text: txt, agreement_hash: h }, { session: s, new: true }).lean();
  if (!l) fail('Nothing to sign');
  await C.notify(await C.ownerId(s), 'Pay out now', `Send ${inr(l.principal - l.disbursal_fee)} to ${ctx.me.full_name}`, s);
};
A.queue_move = async (ctx, { lid, dir }, s) => {
  needOwner(ctx);
  const l = await M.Loan.findOne({ _id: rowId(lid), status: 'queued' }).session(s).lean();
  if (!l) return;
  const o = num(dir) < 0
    ? await M.Loan.findOne({ status: 'queued', queue_position: { $lt: l.queue_position } }).sort({ queue_position: -1 }).session(s).lean()
    : await M.Loan.findOne({ status: 'queued', queue_position: { $gt: l.queue_position } }).sort({ queue_position: 1 }).session(s).lean();
  if (o) {
    await M.Loan.updateOne({ _id: l._id }, { queue_position: o.queue_position }, { session: s });
    await M.Loan.updateOne({ _id: o._id }, { queue_position: l.queue_position }, { session: s });
  }
};
A.run_queue = async (ctx, _a, s) => { needOwner(ctx); await runQueue(s); };
A.mark_paid = async (ctx, { lid, utr }, s) => {
  needOwner(ctx);
  const l = await M.Loan.findOne({ _id: rowId(lid), status: 'awaiting_payout' }).session(s).lean();
  if (!l) fail('Not awaiting payout');
  const p = await lockedProfile(l.member_id, s);
  if (p.status !== 'active') fail(`Member account is ${p.status}, cancel this loan instead of paying it out`);
  utr = str(utr, 100);
  const term = await C.cfg('term_days', s);
  await M.Loan.updateOne({ _id: l._id }, { status: 'active', disbursed_at: clock.now(), disbursal_utr: utr, due_date: clock.addDays(clock.today(), term) }, { session: s });
  await C.insert(M.Ledger, 'ledger_entries', { account: 'pool', entry_type: 'disbursal', amount: -l.principal, loan_id: l._id, member_id: l.member_id, note: utr }, s);
  await C.insert(M.Ledger, 'ledger_entries', { account: 'revenue', entry_type: 'disbursal_fee', amount: l.disbursal_fee, loan_id: l._id, member_id: l.member_id, note: utr }, s);
  await C.audit(ctx.me._id, 'mark_paid', 'loans', l._id, { utr }, s);
  await C.notify(l.member_id, 'Payout sent', `You received ${inr(l.principal - l.disbursal_fee)}. Due in ${term} days.`, s);
};

// ---------- repayments
A.submit_repayment = async (ctx, { lid, pa, utr }, s) => {
  needUser(ctx);
  const l = ctx.me && await M.Loan.findOne({ _id: rowId(lid), member_id: ctx.me._id, status: { $in: M.REPAYABLE } }).session(s).lean();
  if (!l) fail('No repayable loan');
  const op = await C.outP(l._id, s), lt = await C.lateDue(l._id, s);
  pa = amount(pa);
  if (Number.isNaN(pa) || pa < 0 || pa > op || (pa === 0 && op > 0)) fail(`Enter a principal between ₹0.01 and ${inr(op)}`);
  if (pa + lt <= 0) fail('Nothing to pay');
  if (await M.Repayment.exists({ loan_id: l._id, status: 'pending' }).session(s)) fail('A repayment is already awaiting confirmation');
  utr = str(utr, 100);
  await C.insert(M.Repayment, 'repayments', { loan_id: l._id, member_id: ctx.me._id, principal_paid: pa, fee: 0, late_fee_paid: lt, total_paid: pa + lt, utr }, s);
  await C.notify(await C.ownerId(s), 'Confirm repayment', `${inr(pa + lt)} submitted, UTR ${utr || 'NA'}`, s);
};
A.confirm_repayment = async (ctx, { rid }, s) => {
  needOwner(ctx);
  const r = await M.Repayment.findOne({ _id: rowId(rid), status: 'pending' }).session(s).lean();
  if (!r) fail('Not pending');
  const l = await M.Loan.findById(r.loan_id).session(s).lean();
  const op = await C.outP(l._id, s);
  if (r.principal_paid > op) fail(`This repayment is more than the loan still owes (${inr(op)}). Reject it.`);
  if (r.late_fee_paid > await C.lateDue(l._id, s)) fail('This repayment pays more late fees than are owed. Reject it.');
  await M.Repayment.updateOne({ _id: r._id }, { status: 'confirmed', confirmed_at: clock.now() }, { session: s });
  await M.Loan.updateOne({ _id: l._id }, { $inc: { late_fee_paid: r.late_fee_paid } }, { session: s });
  const led = (account, entry_type, amount) => C.insert(M.Ledger, 'ledger_entries', { account, entry_type, amount, loan_id: l._id, member_id: l.member_id }, s);
  if (r.principal_paid > 0) await led('pool', 'repayment_principal', r.principal_paid);
  if (r.fee > 0) await led('revenue', 'repayment_fee', r.fee);
  if (r.late_fee_paid > 0) await led('revenue', 'late_fee', r.late_fee_paid);
  await C.audit(ctx.me._id, 'confirm_repayment', 'repayments', r._id, {}, s);
  await C.notify(l.member_id, 'Repayment confirmed', `${inr(r.total_paid)} confirmed.`, s);
  const op2 = await C.outP(l._id, s), lt2 = await C.lateDue(l._id, s);
  if (op2 === 0 && lt2 === 0) {
    const onTime = clock.today() <= l.due_date;
    await M.Loan.updateOne({ _id: l._id }, { status: 'closed', closed_at: clock.now(), closed_on_time: onTime }, { session: s });
    if (onTime) {
      const m = await lockedProfile(l.member_id, s);
      const nl = Math.min(m.current_limit + await C.cfg('limit_step', s), Math.max(await C.ceilingLimit(s), m.current_limit));
      if (nl > m.current_limit) {
        await M.Profile.updateOne({ _id: m._id }, { current_limit: nl }, { session: s });
        await C.insert(M.LimitHistory, 'limit_history', { member_id: m._id, old_limit: m.current_limit, new_limit: nl, reason: 'growth' }, s);
        await C.notify(m._id, 'Limit raised', 'Your new limit is ' + inr(nl), s);
      }
    } else await C.notify(l.member_id, 'Loan closed', 'Paid after the due date, so your limit was not raised.', s);
  } else if (op2 === 0) {
    await C.notify(l.member_id, 'Late fee still due', `Principal is fully repaid. Please pay the remaining late fee of ${inr(lt2)} to close the loan.`, s);
  }
  await runQueue(s);
};
A.reject_repayment = async (ctx, { rid }, s) => {
  needOwner(ctx);
  const r = await M.Repayment.findOneAndUpdate({ _id: rowId(rid), status: 'pending' }, { status: 'rejected' }, { session: s }).lean();
  if (!r) fail('Not pending');
  await C.audit(ctx.me._id, 'reject_repayment', 'repayments', r._id, {}, s);
  await C.notify(r.member_id, 'Repayment rejected', 'Your repayment could not be verified. Please check the UTR.', s);
};

// ---------- pool, members, settings
A.owner_cash = async (ctx, { kind, amt }, s) => {
  needOwner(ctx);
  amt = amount(amt);
  if (!(amt > 0)) fail('Enter an amount');
  const led = (account, entry_type, amount) => C.insert(M.Ledger, 'ledger_entries', { account, entry_type, amount }, s);
  if (kind === 'topup') await led('pool', 'topup', amt);
  else if (kind === 'withdrawal') { if (amt > await C.freePool(s)) fail('Not enough free pool'); await led('pool', 'withdrawal', -amt); }
  else if (kind === 'revenue_to_pool') {
    if (amt > await C.revBal(s)) fail('Not enough revenue');
    await led('revenue', 'revenue_to_pool', -amt); await led('pool', 'revenue_to_pool', amt);
  } else fail('Unknown kind');
  await C.audit(ctx.me._id, kind, 'ledger_entries', '', { amount: amt }, s);
  await runQueue(s);
};
A.set_limit = async (ctx, { mid, amt }, s) => {
  needOwner(ctx);
  const p = await M.Profile.findOne({ _id: str(mid, 64), role: 'member' }).session(s).lean();
  amt = amount(amt);
  if (!p || !(amt > 0)) fail('Invalid');
  await M.Profile.updateOne({ _id: p._id }, { current_limit: amt }, { session: s });
  await C.insert(M.LimitHistory, 'limit_history', { member_id: p._id, old_limit: p.current_limit, new_limit: amt, reason: 'override' }, s);
  await C.audit(ctx.me._id, 'set_limit', 'profiles', p._id, { old: p.current_limit, new: amt }, s);
  await C.notify(p._id, 'Limit changed', 'Your limit is now ' + inr(amt), s);
};
A.set_status = async (ctx, { mid, st }, s) => {
  needOwner(ctx);
  if (!['active', 'suspended', 'blocked'].includes(st)) fail('Invalid status');
  const r = await M.Profile.updateOne({ _id: str(mid, 64), role: 'member' }, { status: st }, { session: s });
  await C.audit(ctx.me._id, 'set_status', 'profiles', mid, { status: st }, s);
  if (r.matchedCount) await C.notify(String(mid), 'Account ' + st, `Your account status is now ${st}.`, s);
};
const RANGES = {
  fee_rate_bps: v => v > 2000 && 'Processing fee cannot be more than 20%',
  late_fee_rate_bps_per_day: v => v > 200 && 'Late fee cannot be more than 2% a day',
  auto_approve_pct: v => v > 100 && 'Instant approval cannot be more than 100%',
  term_days: v => (v < 1 || v > 365) && 'Enter between 1 and 365 days',
  queue_expiry_days: v => (v < 1 || v > 365) && 'Enter between 1 and 365 days',
  late_fee_max_days: v => (v < 1 || v > 365) && 'Enter between 1 and 365 days',
  grace_days: v => v > 90 && 'Grace period cannot be more than 90 days',
  min_loan: v => v < 100 && 'Enter at least ₹1',
  start_limit: v => v < 100 && 'Enter at least ₹1',
};
A.update_setting = async (ctx, { k, v }, s) => {
  needOwner(ctx);
  const o = await M.Setting.findById(str(k, 60)).session(s).lean();
  if (!o) fail('Unknown setting ' + k);
  v = amount(v);
  if (Number.isNaN(v) || v < 0) fail('Enter a number of 0 or more');
  const bad = RANGES[o._id] && RANGES[o._id](v);
  if (bad) fail(bad);
  await M.Setting.updateOne({ _id: o._id }, { value: v }, { session: s });
  await C.audit(ctx.me._id, 'update_setting', 'settings', o._id, { key: o._id, old: o.value, new: v }, s);
};

// ---------- daily job (idempotent): expiry, overdue, reminders, late fees, default
A.daily_job = async (ctx, _a, s) => {
  if (!ctx.system) needOwner(ctx);
  const t = clock.today(), now = clock.now();
  const g = await C.cfg('grace_days', s), mx = await C.cfg('late_fee_max_days', s), qd = await C.cfg('queue_expiry_days', s);
  const rate = await C.cfg('late_fee_rate_bps_per_day', s), owner = await C.ownerId(s);
  for (const l of await M.Loan.find({ status: 'queued', queue_expires_at: { $lte: now } }).session(s).lean()) {
    await M.Loan.updateOne({ _id: l._id }, { status: 'expired' }, { session: s });
    await C.notify(l.member_id, 'Request expired', 'Your queued request expired.', s);
  }
  const cutoff = new Date(now.getTime() - qd * 86400000);
  for (const l of await M.Loan.find({ status: 'awaiting_signature' }).session(s).lean()) {
    if ((l.ready_at || l.created_at) > cutoff) continue;
    await M.Loan.updateOne({ _id: l._id }, { status: 'expired' }, { session: s });
    await C.notify(l.member_id, 'Request expired', 'You did not sign in time, so your loan request expired.', s);
  }
  for (const l of await M.Loan.find({ status: { $in: ['active', 'overdue'] } }).sort({ _id: 1 }).session(s).lean()) {
    const op = await C.outP(l._id, s);
    let st = l.status;
    if (st === 'active' && t > l.due_date) {
      await M.Loan.updateOne({ _id: l._id }, { status: 'overdue' }, { session: s }); st = 'overdue';
      await C.notifyOnce(l.member_id, 'Loan overdue', `Your loan is overdue. No fee until ${clock.ddMon(clock.addDays(l.due_date, g + 1))}.`, s);
    }
    const left = clock.daysBetween(t, l.due_date);
    if (st === 'active' && (left === 3 || left === 1)) await C.notifyOnce(l.member_id, 'Due soon', `Your loan of ${inr(op)} is due in ${left} day(s).`, s);
    if (st === 'overdue' && op > 0) {
      if (t > clock.addDays(l.due_date, g + mx)) {
        await M.Loan.updateOne({ _id: l._id }, { status: 'defaulted' }, { session: s });
        await M.Profile.updateOne({ _id: l.member_id }, { status: 'suspended' }, { session: s });
        await C.notify(l.member_id, 'Loan defaulted', 'Your account is suspended. Please contact the owner.', s);
        await C.notify(owner, 'Default', 'A member loan has defaulted.', s);
      } else if (t > clock.addDays(l.due_date, g)) {
        const a = roundHalf(op * rate / 10000);
        if (a > 0) {
          const r = await M.LateFee.updateOne({ loan_id: l._id, fee_date: t }, { $setOnInsert: { outstanding_principal: op, amount: a } }, { upsert: true, session: s });
          if (r.upsertedCount) await C.notify(l.member_id, 'Late fee added', `A late fee of ${inr(a)} was added today.`, s);
        }
      }
    }
  }
  await runQueue(s);
};

// Actions callable from the app, and whether they change data (writes run in a serialised transaction).
const READS = new Set(['is_owner_email', 'owner_info', 'fund_summary']);
async function call(name, ctx, args = {}) {
  if (!Object.prototype.hasOwnProperty.call(A, name)) fail('Unknown action', 404);
  if (args === null || typeof args !== 'object' || Array.isArray(args)) args = {};
  if (READS.has(name)) return A[name](ctx, args, null);
  return C.tx(s => A[name](ctx, args, s));
}

module.exports = { call, actions: A, READS };
