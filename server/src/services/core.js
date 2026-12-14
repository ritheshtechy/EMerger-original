// Shared helpers used inside a transaction. Every helper takes `s`, the Mongo session.
const mongoose = require('mongoose');
const clock = require('../lib/clock');
const M = require('../models');

// Run fn(session) in one transaction, serialised with every other money-changing transaction.
async function tx(fn) {
  const s = await mongoose.startSession();
  try {
    let out;
    await s.withTransaction(async () => {
      await M.Lock.updateOne({ _id: 'global' }, { $inc: { v: 1 } }, { session: s, upsert: true });
      out = await fn(s);
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    return out;
  } finally { await s.endSession(); }
}

async function nextId(name, s) {
  const c = await M.Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true, session: s });
  return c.seq;
}
async function insert(Model, name, doc, s) {
  const [d] = await Model.create([{ _id: await nextId(name, s), ...doc }], { session: s });
  return d;
}

async function cfg(k, s) {
  const d = await M.Setting.findById(k).session(s).lean();
  if (!d) throw new Error('Missing setting ' + k);
  return d.value;
}
async function allSettings(s) {
  const rows = await M.Setting.find().session(s || null).lean();
  return Object.fromEntries(rows.map(r => [r._id, r.value]));
}

const sum = async (Model, match, field, s) => {
  const r = await Model.aggregate([{ $match: match }, { $group: { _id: null, t: { $sum: '$' + field } } }]).session(s || null);
  return r.length ? r[0].t : 0;
};

const poolBal = s => sum(M.Ledger, { account: 'pool' }, 'amount', s);
const revBal = s => sum(M.Ledger, { account: 'revenue' }, 'amount', s);
async function outP(lid, s) {
  const l = await M.Loan.findById(lid).session(s || null).lean();
  if (!l) return null;
  return l.principal - await sum(M.Repayment, { loan_id: lid, status: 'confirmed' }, 'principal_paid', s);
}
async function lateDue(lid, s) {
  const l = await M.Loan.findById(lid).session(s || null).lean();
  if (!l) return null;
  return await sum(M.LateFee, { loan_id: lid }, 'amount', s) - l.late_fee_paid;
}
async function freePool(s) {
  return await poolBal(s) - await sum(M.Loan, { status: { $in: ['awaiting_signature', 'awaiting_payout'] } }, 'principal', s);
}
async function outstandingAll(s) {
  const loans = await M.Loan.find({ status: { $in: M.REPAYABLE } }, { _id: 1 }).session(s || null).lean();
  let t = 0; for (const l of loans) t += await outP(l._id, s);
  return t;
}
async function ceilingLimit(s) {
  const members = await M.Profile.countDocuments({ role: 'member', status: 'active' }).session(s || null);
  return Math.trunc((await poolBal(s) + await outstandingAll(s)) / Math.max(members, 1));
}
const ownerId = async s => (await M.Profile.findOne({ role: 'owner' }, { _id: 1 }).session(s || null).lean())?._id || null;

async function notify(u, title, body, s) {
  if (!u) return;
  await insert(M.Notification, 'notifications', { user_id: u, title, body }, s);
}
// Only once per (user, title, body) per Indian calendar day
async function notifyOnce(u, title, body, s) {
  if (!u) return;
  const t = clock.today();
  const same = await M.Notification.find({ user_id: u, title, body }, { created_at: 1 }).session(s).lean();
  if (same.some(n => clock.ist(n.created_at) === t)) return;
  await notify(u, title, body, s);
}
async function audit(actor, action, table, id, details, s) {
  await insert(M.Audit, 'audit_log', { actor_id: actor || null, action, target_table: table, target_id: String(id ?? ''), details: details || {} }, s);
}

module.exports = { tx, nextId, insert, cfg, allSettings, sum, poolBal, revBal, outP, lateDue, freePool, outstandingAll, ceilingLimit, ownerId, notify, notifyOnce, audit };
