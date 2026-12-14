// What each signed-in person may read. This replaces Postgres row-level security:
// members get only their own rows; the owner gets everything.
const M = require('../models');
const A = require('./actions').actions;

const out = d => { if (!d) return d; const { _id, google_sub, ...r } = d; return { id: _id, ...r }; };
const outAll = a => a.map(out);

async function state(ctx) {
  const me = ctx.me, owner = me.role === 'owner';
  const mine = owner ? {} : { member_id: me._id };
  const loans = await M.Loan.find(mine).sort({ _id: -1 }).lean();
  const ids = loans.map(l => l._id);
  const [reps, lf, pr, nt, se, lh] = await Promise.all([
    M.Repayment.find(mine).sort({ _id: -1 }).lean(),
    M.LateFee.find(owner ? {} : { loan_id: { $in: ids } }).lean(),
    owner ? M.Profile.find().lean() : M.Profile.find({ _id: me._id }).lean(),
    M.Notification.find({ user_id: me._id }).sort({ _id: -1 }).limit(20).lean(),
    M.Setting.find().lean(),
    M.LimitHistory.find(owner ? {} : { member_id: me._id }).sort({ _id: -1 }).limit(30).lean(),
  ]);
  const D = {
    loans: outAll(loans),
    reps: outAll(reps), lf: lf.map(({ _id, ...r }) => r), pr: outAll(pr), nt: outAll(nt), lh: outAll(lh),
    set: Object.fromEntries(se.map(s => [s._id, s.value])),
    owner: await A.owner_info(ctx, {}, null) || {},
  };
  if (owner) {
    const [led, au, iv] = await Promise.all([
      M.Ledger.find().sort({ _id: -1 }).limit(30).lean(),
      M.Audit.find().sort({ _id: -1 }).limit(30).lean(),
      M.Invite.find().sort({ created_at: -1 }).lean(),
    ]);
    Object.assign(D, { led: outAll(led), au: outAll(au), iv: iv.map(i => ({ code: i._id, ...out(i), id: undefined })), fs: await A.fund_summary(ctx, {}, null) });
  }
  return D;
}

// Owner-only full exports (ledger PDF and CSV backup)
const TABLES = {
  profiles: M.Profile, invites: M.Invite, loans: M.Loan, repayments: M.Repayment, late_fees: M.LateFee,
  ledger_entries: M.Ledger, limit_history: M.LimitHistory, notifications: M.Notification, audit_log: M.Audit, settings: M.Setting,
};
async function table(name, limit = 10000) {
  const Model = TABLES[name];
  if (!Model) return null;
  const rows = await Model.find().sort({ _id: -1 }).limit(limit).lean();
  if (name === 'settings') return rows.map(r => ({ key: r._id, value: r.value }));
  if (name === 'invites') return rows.map(({ _id, ...r }) => ({ code: _id, ...r }));
  if (name === 'late_fees') return rows.map(({ _id, ...r }) => r);
  return rows.map(out);
}

module.exports = { state, table, out, TABLES };
