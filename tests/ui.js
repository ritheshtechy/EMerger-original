// UI smoke test: serves app/ locally, swaps the Supabase SDK for an in-memory fake,
// renders every tab for owner and for a member in each loan state, and records JS errors.
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = require('path').join(__dirname, '..', 'app');
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); return } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(b) }) }).listen(8765);

const FAKE = (fx) => `window.supabase={createClient(){const FX=${JSON.stringify(fx)};
 const res=d=>Promise.resolve({data:d,error:null});
 const qb=t=>{let rows=(FX.tables[t]||[]).slice(),single=false;const b={select(){return b},eq(k,v){rows=rows.filter(r=>r[k]===v);return b},order(){return b},limit(n){rows=rows.slice(0,n);return b},range(){return b},
   maybeSingle(){single=true;return b},then(ok,no){return res(single?(rows[0]||null):rows).then(ok,no)}};return b};
 return{auth:{onAuthStateChange(){},getSession:()=>res({session:FX.uid?{}:null}),getUser:()=>res({user:FX.uid?{id:FX.uid}:null}),signOut:()=>res(null),signInWithOAuth:()=>res(null)},
  from:qb,rpc:(n)=>res(FX.rpc[n]===undefined?null:FX.rpc[n]),channel(){const c={on(){return c},subscribe(){return c}};return c}}}}`;

const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const owner = { id: 'o', full_name: 'Owner <b>X</b>', role: 'owner', status: 'active', current_limit: 0, upi_id: 'o@upi', mobile: '9000000000' };
const STATES = ['pending_owner_approval', 'queued', 'awaiting_signature', 'awaiting_payout', 'active', 'overdue', 'defaulted', 'closed', 'rejected', 'cancelled', 'expired'];
const members = STATES.map((s, i) => ({ id: 'm' + i, full_name: 'Member ' + s + (i === 0 ? ' <img src=x onerror=alert(1)>' : ''), role: 'member', status: i === 6 ? 'suspended' : 'active', current_limit: 100000, upi_id: 'm' + i + '@upi', mobile: '91000000' + String(i).padStart(2, '0') }));
const loans = STATES.map((s, i) => ({ id: i + 1, member_id: 'm' + i, principal: 100000, disbursal_fee: 5000, status: s, auto_approved: false, queue_position: s === 'queued' ? 1 : null,
  queue_expires_at: d(5), due_date: ['active', 'overdue', 'defaulted', 'closed'].includes(s) ? d(s === 'active' ? 10 : -20) : null, late_fee_paid: 0, closed_on_time: s === 'closed', created_at: d(-30), disbursed_at: d(-30), signed_at: d(-30), signed_name: 'M', agreement_text: 'x'.repeat(400) }));
const reps = [{ id: 1, loan_id: 5, member_id: 'm4', principal_paid: 20000, fee: 0, late_fee_paid: 0, total_paid: 20000, utr: 'U1', status: 'confirmed', created_at: d(-5) },
  { id: 2, loan_id: 6, member_id: 'm5', principal_paid: 10000, fee: 0, late_fee_paid: 1200, total_paid: 11200, utr: 'U2', status: 'pending', created_at: d(-1) }];
const lf = [{ loan_id: 6, fee_date: d(-2), outstanding_principal: 100000, amount: 400 }, { loan_id: 7, fee_date: d(-3), outstanding_principal: 100000, amount: 400 }];
const settings = Object.entries({ fee_rate_bps: 500, late_fee_rate_bps_per_day: 40, term_days: 30, grace_days: 7, late_fee_max_days: 30, start_limit: 100000, limit_step: 100000, auto_approve_pct: 50, min_loan: 50000, queue_expiry_days: 7 }).map(([key, value]) => ({ key, value }));
const base = { profiles: [owner, ...members], loans, repayments: reps, late_fees: lf, settings, notifications: [{ id: 1, user_id: 'o', title: 'Hi', body: '<script>x</script>', created_at: d(0) }], limit_history: [],
  ledger_entries: [{ id: 1, account: 'pool', entry_type: 'topup', amount: 1000000, created_at: d(-40) }], audit_log: [{ id: 1, action: 'approve_loan', target_table: 'loans', target_id: '1', details: {}, created_at: d(-1) }],
  invites: [{ code: 'ABC123', status: 'open', expires_at: d(5), created_at: d(0) }] };
members.push({ ...members[4], id: 'm11', full_name: 'Late fee only', mobile: '9100000011' });
loans.push({ ...loans[5], id: 12, member_id: 'm11' }); reps.push({ id: 3, loan_id: 12, member_id: 'm11', principal_paid: 100000, fee: 0, late_fee_paid: 0, total_paid: 100000, utr: 'U3', status: 'confirmed', created_at: d(-1) });
lf.push({ loan_id: 12, fee_date: d(-1), outstanding_principal: 100000, amount: 400 }); base.profiles.push(members[11]);
const rpc = { owner_info: { name: 'Owner', upi_id: 'o@upi' }, fund_summary: { pool: 900000, free: 700000, revenue: 5000, ceiling: 100000, outstanding: 300000, fees: 5000, late_fees: 0 }, is_owner_email: false };

const cases = [['signed out', { uid: null }], ['new google user (join screen)', { uid: 'new' }], ['owner email, not claimed', { uid: 'new', ownerMail: true }],
  ['legacy profile without mobile', { uid: 'm4', nomob: true }], ['owner', { uid: 'o' }], ...members.map(m => ['member in ' + m.id + ' / ' + loans[+m.id.slice(1)].status, { uid: m.id }]),
  ['owner with empty data', { uid: 'o', empty: true }], ['member, no loans at all', { uid: 'm4', empty: true }]];

(async () => {
  const br = await chromium.launch(); let total = 0, bad = 0;
  for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) for (const [name, c] of cases) {
    const t = JSON.parse(JSON.stringify(base)); if (c.nomob) t.profiles.find(p => p.id === c.uid).mobile = null;
    if (c.empty) { for (const k of ['loans', 'repayments', 'late_fees', 'notifications', 'ledger_entries', 'audit_log', 'invites']) t[k] = []; t.profiles = t.profiles.filter(p => p.id === c.uid || p.role === 'owner') }
    if (c.uid === 'new') t.profiles = t.profiles.filter(p => p.id !== 'new');
    const pg = await br.newPage({ viewport: vp }); const errs = [];
    pg.on('pageerror', e => errs.push('pageerror: ' + e.message)); pg.on('console', m => { if (m.type() === 'error' && !/favicon|sw\.js|404/.test(m.text())) errs.push('console: ' + m.text()) });
    pg.on('dialog', dl => { errs.push('XSS dialog fired: ' + dl.message()); dl.dismiss() });
    await pg.route('**/vendor/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: FAKE({ uid: c.uid, tables: t, rpc: { ...rpc, is_owner_email: !!c.ownerMail } }) }));
    await pg.goto('http://localhost:8765/'); await pg.waitForTimeout(400);
    // visit every tab, open the bell drawer, type into amount inputs
    const tabs = await pg.$$eval('[data-t]', a => [...new Set(a.map(x => x.dataset.t))]);
    for (const tb of tabs) { await pg.click(`[data-t="${tb}"]`).catch(e => errs.push('click ' + tb + ': ' + e.message.split('\n')[0])); await pg.waitForTimeout(120);
      for (const id of ['amt', 'ra']) if (await pg.$('#' + id + ':visible')) { await pg.fill('#' + id, '123.45'); await pg.fill('#' + id, '-5'); await pg.fill('#' + id, 'abc').catch(() => {}); await pg.fill('#' + id, '') }
      for (const sel of ['[data-lf="pool"]', '[data-lf="all"]', '[data-chip]']) if (await pg.$(sel)) await pg.click(sel).catch(() => {});
    }
    if (c.uid === 'm11') { await pg.click('[data-t="home"]'); const btn = await pg.$('[data-a="payupi"]'); if (!btn) errs.push('no pay button for late-fee-only loan');
      else { await pg.evaluate(() => { window.__nav = []; }); await pg.route('upi://**', r => r.abort()).catch(() => {}); await btn.click().catch(() => {}); await pg.waitForTimeout(200);
        const t = await pg.textContent('#app'); if (!/Pay ₹4\.00/.test(t)) errs.push('late-fee-only pay step not shown: ' + (await pg.textContent('#banner-zone'))) } }
    if (await pg.$('#bell:visible')) { await pg.click('#bell'); await pg.waitForTimeout(100) }
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (overflow) errs.push('horizontal overflow at ' + vp.width + 'px');
    total++; if (errs.length) bad++;
    console.log((errs.length ? 'FAIL ' : 'PASS ') + vp.width + 'px  ' + name + (errs.length ? '\n   ' + [...new Set(errs)].join('\n   ') : ''));
    if (vp.width === 390 && ['owner', 'member in m2 / awaiting_signature', 'member in m11 / overdue'].includes(name)) await pg.screenshot({ path: `${__dirname}/shot-${name.replace(/\W+/g, '_')}.png`, fullPage: true });
    await pg.close();
  }
  console.log(`\nUI cases: ${total}, with errors: ${bad}`); await br.close(); srv.close();
})();
