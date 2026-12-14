// MongoDB collections. Field names match the old Postgres tables so data migrates 1:1.
// Amounts are integer paise. Dates that are calendar days (due_date, fee_date) are 'YYYY-MM-DD' strings.
const mongoose = require('mongoose');
const clock = require('../lib/clock');
const { Schema, model } = mongoose;

const opts = { versionKey: false, id: false, strict: 'throw' };
const created = { type: Date, default: () => clock.now() };
const int = (extra = {}) => ({ type: Number, validate: { validator: Number.isSafeInteger, message: 'must be a whole number' }, ...extra });

const LOAN_STATUS = ['pending_owner_approval', 'queued', 'awaiting_signature', 'awaiting_payout', 'active', 'overdue', 'defaulted', 'closed', 'rejected', 'cancelled', 'expired'];
const LIVE = ['pending_owner_approval', 'queued', 'awaiting_signature', 'awaiting_payout', 'active', 'overdue', 'defaulted'];
const REPAYABLE = ['active', 'overdue', 'defaulted'];

// Auto-increment numbers for loans, repayments etc. (the app shows "Loan #8")
const Counter = model('Counter', new Schema({ _id: String, seq: Number }, opts));
// Every money-changing transaction writes this one document first, so they run one at a time
// (MongoDB aborts and retries the second writer). This replaces Postgres pg_advisory_xact_lock(1).
const Lock = model('Lock', new Schema({ _id: String, v: Number }, opts));

const Setting = model('Setting', new Schema({ _id: String, value: int({ required: true, min: 0 }) }, opts));

const Profile = model('Profile', new Schema({
  _id: String, // uuid (kept from Supabase for migrated users)
  google_sub: { type: String, index: { unique: true, sparse: true } },
  full_name: { type: String, required: true, maxlength: 120 },
  email: { type: String, lowercase: true, trim: true, index: true },
  upi_id: { type: String, required: true, maxlength: 120 },
  mobile: { type: String, match: /^[6-9][0-9]{9}$/, index: { unique: true, sparse: true } },
  role: { type: String, enum: ['owner', 'member'], default: 'member' },
  status: { type: String, enum: ['active', 'suspended', 'blocked'], default: 'active' },
  current_limit: int({ default: 100000, min: 0 }),
  terms_accepted_at: created,
  created_at: created,
}, opts));

const Invite = model('Invite', new Schema({
  _id: String, // the code
  created_by: String,
  expires_at: { type: Date, default: () => new Date(clock.now().getTime() + 7 * 86400000) },
  used_by: String,
  status: { type: String, enum: ['open', 'used', 'expired'], default: 'open' },
  created_at: created,
}, opts));

const Loan = model('Loan', new Schema({
  _id: Number,
  member_id: { type: String, required: true, index: true },
  principal: int({ required: true, min: 1 }),
  disbursal_fee: int({ required: true, min: 0 }),
  status: { type: String, enum: LOAN_STATUS, required: true, index: true },
  auto_approved: { type: Boolean, default: false },
  queue_position: int(), queue_expires_at: Date, ready_at: Date,
  signed_at: Date, signed_name: String, agreement_text: String, agreement_hash: String,
  disbursed_at: Date, disbursal_utr: String, due_date: String,
  closed_at: Date, closed_on_time: Boolean,
  late_fee_paid: int({ default: 0, min: 0 }),
  created_at: created,
}, opts));

const Repayment = model('Repayment', new Schema({
  _id: Number,
  loan_id: { type: Number, required: true, index: true },
  member_id: { type: String, required: true, index: true },
  principal_paid: int({ required: true, min: 0 }),
  fee: int({ required: true, min: 0 }),
  late_fee_paid: int({ default: 0, min: 0 }),
  total_paid: int({ required: true, min: 1 }),
  utr: String,
  status: { type: String, enum: ['pending', 'confirmed', 'rejected'], default: 'pending' },
  confirmed_at: Date,
  created_at: created,
}, opts));

const lateFeeSchema = new Schema({
  loan_id: { type: Number, required: true }, fee_date: { type: String, required: true },
  outstanding_principal: int({ required: true }), amount: int({ required: true, min: 1 }),
}, opts);
lateFeeSchema.index({ loan_id: 1, fee_date: 1 }, { unique: true });
const LateFee = model('LateFee', lateFeeSchema);

// Insert-only: any update or delete through Mongoose throws.
const ledgerSchema = new Schema({
  _id: Number,
  account: { type: String, enum: ['pool', 'revenue'], required: true },
  entry_type: { type: String, required: true },
  amount: int({ required: true }),
  loan_id: Number, member_id: String, note: String,
  created_at: created,
}, opts);
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndReplace'])
  ledgerSchema.pre(op, () => { throw new Error('ledger is insert-only (insert a reversal instead)'); });
ledgerSchema.pre('save', function () { if (!this.isNew) throw new Error('ledger is insert-only (insert a reversal instead)'); });
const Ledger = model('LedgerEntry', ledgerSchema, 'ledger_entries');

const LimitHistory = model('LimitHistory', new Schema({
  _id: Number, member_id: String, old_limit: Number, new_limit: Number, reason: String, created_at: created,
}, opts), 'limit_history');

const Notification = model('Notification', new Schema({
  _id: Number, user_id: { type: String, index: true }, channel: { type: String, default: 'in_app' },
  title: String, body: String, read_at: Date, created_at: created,
}, opts));

const Audit = model('AuditLog', new Schema({
  _id: Number, actor_id: String, action: String, target_table: String, target_id: String,
  details: { type: Schema.Types.Mixed, default: {} }, created_at: created,
}, opts), 'audit_log');

const DEFAULT_SETTINGS = {
  fee_rate_bps: 500, late_fee_rate_bps_per_day: 40, term_days: 30, grace_days: 7, late_fee_max_days: 30,
  start_limit: 100000, limit_step: 100000, auto_approve_pct: 50, min_loan: 50000, queue_expiry_days: 7,
};

// Create collections, indexes, the lock document and any missing settings. Safe to run on every start.
async function init() {
  for (const m of [Counter, Lock, Setting, Profile, Invite, Loan, Repayment, LateFee, Ledger, LimitHistory, Notification, Audit]) {
    await m.createCollection().catch(() => {});
    await m.syncIndexes();
  }
  await Lock.updateOne({ _id: 'global' }, { $setOnInsert: { v: 0 } }, { upsert: true });
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS))
    await Setting.updateOne({ _id: k }, { $setOnInsert: { value: v } }, { upsert: true });
}

module.exports = {
  Counter, Lock, Setting, Profile, Invite, Loan, Repayment, LateFee, Ledger, LimitHistory, Notification, Audit,
  LOAN_STATUS, LIVE, REPAYABLE, DEFAULT_SETTINGS, init,
};
