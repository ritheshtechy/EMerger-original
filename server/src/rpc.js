// The actions the app may call. Each maps to an existing Postgres function in supabase/*.sql,
// called as the signed-in person. Internal helpers (run_queue, _notify, ...) are not listed.
const { asUser } = require('./db');

class AppError extends Error { constructor(m, status = 400) { super(m); this.status = status; } }

const SIG = {
  is_owner_email: [], owner_info: [], fund_summary: [],
  claim_owner: [['nm', 'text'], ['upi', 'text'], ['mob', 'text']],
  join_app: [['ic', 'text'], ['nm', 'text'], ['upi', 'text'], ['mob', 'text']],
  set_my_mobile: [['mob', 'text']],
  create_invite: [],
  request_loan: [['amt', 'bigint']],
  approve_loan: [['lid', 'bigint']], reject_loan: [['lid', 'bigint']], cancel_loan: [['lid', 'bigint']],
  sign_loan: [['lid', 'bigint'], ['txt', 'text'], ['h', 'text']],
  queue_move: [['lid', 'bigint'], ['dir', 'int']],
  mark_paid: [['lid', 'bigint'], ['utr', 'text']],
  submit_repayment: [['lid', 'bigint'], ['pa', 'bigint'], ['utr', 'text']],
  confirm_repayment: [['rid', 'bigint']], reject_repayment: [['rid', 'bigint']],
  owner_cash: [['kind', 'text'], ['amt', 'bigint']],
  set_limit: [['mid', 'uuid'], ['amt', 'bigint']], set_status: [['mid', 'uuid'], ['st', 'text']],
  update_setting: [['k', 'text'], ['v', 'bigint']],
  daily_job: [],
};
const READS = new Set(['is_owner_email', 'owner_info', 'fund_summary']);

// Postgres error -> safe message for the person using the app
function translate(e) {
  if (e instanceof AppError) return e;
  switch (e.code) {
    case 'P0001': return new AppError(e.message);                              // raise exception in our SQL: written for users
    case '42501': return new AppError(/owner/i.test(e.message) ? 'Owner only' : 'Not allowed', 403);
    case '22P02': case '22003': case '22023': case '23514': case '23502': return new AppError('Invalid input');
    case '23505': return new AppError('This is already registered');
    default: return e;
  }
}

async function call(user, name, args) {
  if (!Object.prototype.hasOwnProperty.call(SIG, name)) throw new AppError('Unknown action', 404);
  if (!user) throw new AppError('Please sign in', 401);
  if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
  const sig = SIG[name], vals = [];
  for (const [k] of sig) {
    const v = args[k];
    if (v !== undefined && v !== null && typeof v === 'object') throw new AppError('Invalid input');
    vals.push(v === undefined ? null : typeof v === 'string' ? v : v === null ? null : String(v));
  }
  const sql = `select public.${name}(${sig.map(([k, t], i) => `${k} => $${i + 1}::${t}`).join(', ')}) as r`;
  try { return await asUser(user, async c => (await c.query(sql, vals)).rows[0].r); }
  catch (e) { throw translate(e); }
}

module.exports = { call, translate, AppError, SIG, READS };
