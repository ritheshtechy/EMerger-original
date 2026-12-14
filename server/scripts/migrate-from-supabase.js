// One-time copy of all data from the old Supabase (Postgres) database into MongoDB.
//
//   SUPABASE_DB_URL="postgresql://postgres:PASSWORD@db.xxxx.supabase.co:5432/postgres" \
//   MONGODB_URI="mongodb+srv://..." node scripts/migrate-from-supabase.js [--dry-run]
//
// Find SUPABASE_DB_URL in Supabase > Project Settings > Database > Connection string (URI).
// The MongoDB database must be empty (no profiles yet). Nothing is changed in Supabase.
// Ids are kept, so "Loan #8" stays loan #8. Members keep their accounts: on their first Google
// sign-in the app links the profile by its verified Google email.
const mongoose = require('mongoose');
const { Client, types } = require('pg');
const M = require('../src/models');

types.setTypeParser(20, v => Number(v));   // bigint -> number (paise and ids fit safely)
types.setTypeParser(1082, v => v);         // date -> 'YYYY-MM-DD' string, as the new app stores it
const DRY = process.argv.includes('--dry-run');

const TABLES = [
  ['settings', M.Setting, r => ({ _id: r.key, value: Number(r.value) })],
  ['profiles', M.Profile, r => strip({ _id: r.id, full_name: r.full_name, email: r.email ? r.email.toLowerCase() : undefined, upi_id: r.upi_id, mobile: r.mobile || undefined, role: r.role, status: r.status, current_limit: r.current_limit, terms_accepted_at: r.terms_accepted_at, created_at: r.created_at })],
  ['invites', M.Invite, r => strip({ _id: r.code, created_by: r.created_by, expires_at: r.expires_at, used_by: r.used_by, status: r.status, created_at: r.created_at })],
  ['loans', M.Loan, r => strip({ _id: r.id, member_id: r.member_id, principal: r.principal, disbursal_fee: r.disbursal_fee, status: r.status, auto_approved: r.auto_approved, queue_position: r.queue_position, queue_expires_at: r.queue_expires_at,
    ready_at: r.ready_at, signed_at: r.signed_at, signed_name: r.signed_name, agreement_text: r.agreement_text, agreement_hash: r.agreement_hash, disbursed_at: r.disbursed_at, disbursal_utr: r.disbursal_utr, due_date: r.due_date,
    closed_at: r.closed_at, closed_on_time: r.closed_on_time, late_fee_paid: r.late_fee_paid, created_at: r.created_at })],
  ['repayments', M.Repayment, r => strip({ _id: r.id, loan_id: r.loan_id, member_id: r.member_id, principal_paid: r.principal_paid, fee: r.fee, late_fee_paid: r.late_fee_paid, total_paid: r.total_paid, utr: r.utr, status: r.status, confirmed_at: r.confirmed_at, created_at: r.created_at })],
  ['late_fees', M.LateFee, r => ({ loan_id: r.loan_id, fee_date: r.fee_date, outstanding_principal: r.outstanding_principal, amount: r.amount }), 'where amount>0'],
  ['ledger_entries', M.Ledger, r => strip({ _id: r.id, account: r.account, entry_type: r.entry_type, amount: r.amount, loan_id: r.loan_id, member_id: r.member_id, note: r.note, created_at: r.created_at })],
  ['limit_history', M.LimitHistory, r => strip({ _id: r.id, member_id: r.member_id, old_limit: r.old_limit, new_limit: r.new_limit, reason: r.reason, created_at: r.created_at })],
  ['notifications', M.Notification, r => strip({ _id: r.id, user_id: r.user_id, channel: r.channel, title: r.title, body: r.body, read_at: r.read_at, created_at: r.created_at })],
  ['audit_log', M.Audit, r => strip({ _id: r.id, actor_id: r.actor_id, action: r.action, target_table: r.target_table, target_id: r.target_id, details: r.details || {}, created_at: r.created_at })],
];
const COUNTERS = ['loans', 'repayments', 'ledger_entries', 'limit_history', 'notifications', 'audit_log'];
function strip(o) { for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined) delete o[k]; return o; }

(async () => {
  if (!process.env.SUPABASE_DB_URL || !process.env.MONGODB_URI) { console.error('Set SUPABASE_DB_URL and MONGODB_URI'); process.exit(1); }
  const pg = new Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: /localhost|127\.0\.0\.1|host=\//.test(process.env.SUPABASE_DB_URL) ? false : { rejectUnauthorized: false } });
  await pg.connect();
  await mongoose.connect(process.env.MONGODB_URI);
  await M.init();
  if (await M.Profile.estimatedDocumentCount() > 0) { console.error('MongoDB already has profiles. Use an empty database.'); process.exit(1); }
  const cols = async t => (await pg.query('select column_name from information_schema.columns where table_schema=$1 and table_name=$2', ['public', t])).rows.map(r => r.column_name);

  const counts = {};
  const s = await mongoose.startSession();
  try {
    await s.withTransaction(async () => {
      for (const [t, Model, map, where] of TABLES) {
        if (!(await cols(t)).length) { console.log(`skip ${t} (not in Supabase)`); continue; }
        const rows = (await pg.query(`select * from public.${t} ${where || ''}`)).rows;
        const docs = rows.map(map);
        if (t === 'settings') { for (const d of docs) await M.Setting.updateOne({ _id: d._id }, { value: d.value }, { upsert: true, session: s }); }
        else if (docs.length) await Model.insertMany(docs, { session: s, ordered: true });
        counts[t] = docs.length;
      }
      for (const c of COUNTERS) {
        const max = (await pg.query(`select coalesce(max(id),0) m from public.${c}`).catch(() => ({ rows: [{ m: 0 }] }))).rows[0].m;
        await M.Counter.updateOne({ _id: c }, { seq: Number(max) }, { upsert: true, session: s });
      }
      // Check: pool and revenue balances must match exactly
      const pgBal = (await pg.query("select coalesce(sum(amount) filter (where account='pool'),0) p, coalesce(sum(amount) filter (where account='revenue'),0) r from public.ledger_entries")).rows[0];
      const mBal = await M.Ledger.aggregate([{ $group: { _id: '$account', t: { $sum: '$amount' } } }]).session(s);
      const get = k => (mBal.find(x => x._id === k) || {}).t || 0;
      if (get('pool') !== Number(pgBal.p) || get('revenue') !== Number(pgBal.r)) throw new Error(`Balance check failed: pool ${get('pool')} vs ${pgBal.p}, revenue ${get('revenue')} vs ${pgBal.r}`);
      console.log(`Balances match: pool ${Number(pgBal.p) / 100}, revenue ${Number(pgBal.r) / 100}`);
      if (DRY) throw Object.assign(new Error('dry run'), { dry: true });
    });
    console.log('Copied:', counts);
    const ow = (await pg.query("select value from public.app_config where key='owner_email'").catch(() => ({ rows: [] }))).rows[0];
    if (ow) console.log(`Set OWNER_EMAIL=${ow.value} on the server.`);
    console.log('Done. Members sign in with the same Google account as before.');
  } catch (e) {
    if (e.dry) console.log('Dry run OK, nothing written. Would copy:', counts);
    else { console.error('Migration failed, nothing was written:', e.message); process.exitCode = 1; }
  } finally { await s.endSession(); await pg.end(); await mongoose.disconnect(); }
})();
