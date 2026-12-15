// UI smoke test: serves app/ locally, swaps the Supabase SDK for an in-memory fake,
// renders every tab for owner and for a member in each loan state, and records JS errors.
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = require('path').join(__dirname, '..', 'app');
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); return } r.writeHead(200, { 'content-type': ({ js: 'text/javascript', html: 'text/html', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' })[f.split('.').pop()] || 'application/octet-stream' }); r.end(b) }) }).listen(8765);

const FAKE = (fx) => `window.supabase={createClient(){const FX=${JSON.stringify(fx)};
 const res=d=>Promise.resolve({data:d,error:null});
 const qb=t=>{let rows=(FX.tables[t]||[]).slice(),single=false;const b={select(){return b},gte(k,v){rows=rows.filter(r=>r[k]>=v);return b},eq(k,v){rows=rows.filter(r=>r[k]===v);return b},order(){return b},limit(n){rows=rows.slice(0,n);return b},range(){return b},
   maybeSingle(){single=true;return b},then(ok,no){return res(single?(rows[0]||null):rows).then(ok,no)}};return b};
 return{auth:{onAuthStateChange(){},getSession:()=>res({session:FX.uid?{}:null}),getUser:()=>res({user:FX.uid?{id:FX.uid}:null}),signOut:()=>res(null),signInWithOAuth:()=>res(null)},
  from:qb,rpc:(n,a)=>{(window.__rpc=window.__rpc||[]).push([n,a]);return res(FX.rpc[n]===undefined?null:FX.rpc[n])},channel(){const c={on(){return c},subscribe(){return c}};return c}}}}`;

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
// Emerger Fund: m4 has an active fund with interest and a withdrawal on the way, m3 must pay for a fund, m5's payment waits for the owner
base.settings.push(...Object.entries({ funds_enabled: 1, fund_rate_bps: 1200, fund_early_fee_bps: 100, fund_min: 10000 }).map(([key, value]) => ({ key, value })));
const fundTxt = 'BOND AGREEMENT. '.repeat(30);
base.funds = [
  { id: 1, member_id: 'm4', principal: 500000, balance: 400000, tenure_months: 6, rate_bps: 1200, early_fee_bps: 100, status: 'active', start_date: d(-40), maturity_date: d(140), signed_at: d(-41), signed_name: 'M4', agreement_text: fundTxt, agreement_hash: 'ab'.repeat(32), pay_utr: '111122223333', created_at: d(-41) },
  { id: 2, member_id: 'm3', principal: 20000, balance: 0, tenure_months: 3, rate_bps: 1200, early_fee_bps: 100, status: 'awaiting_payment', pay_rejected: true, signed_at: d(0), agreement_text: fundTxt, created_at: d(0) },
  { id: 3, member_id: 'm5', principal: 100000, balance: 0, tenure_months: 12, rate_bps: 1200, early_fee_bps: 100, status: 'awaiting_confirmation', pay_utr: '999988887777', pay_submitted_at: d(0), signed_at: d(0), agreement_text: fundTxt, created_at: d(0) },
  { id: 4, member_id: 'm4', principal: 30000, balance: 0, tenure_months: 3, rate_bps: 1200, early_fee_bps: 100, status: 'closed', closed_reason: 'matured', created_at: d(-120) }];
base.fund_payouts = [
  { id: 1, fund_id: 1, member_id: 'm4', kind: 'interest', period: '2026-11', gross: 4932, fee: 0, net: 4932, status: 'paid', utr: '123123123123', paid_at: d(-10), created_at: d(-12) },
  { id: 2, fund_id: 1, member_id: 'm4', kind: 'withdrawal', gross: 100000, fee: 1000, net: 99000, status: 'due', created_at: d(0) },
  { id: 3, fund_id: 1, member_id: 'm4', kind: 'interest', period: '2026-12', gross: 3945, fee: 0, net: 3945, status: 'due', created_at: d(0) }];
base.fund_accruals = [{ fund_id: 1, d: d(-1), amount: 131.506849 }, { fund_id: 1, d: d(0), amount: 131.506849 }];
base.pay_transactions = [
  { attempt_id: 'a1', member_id: 'm4', method: 'qr', payee_name: 'Chai Point', payee_upi: 'chai@okicici', amount: 4500, category: 'Snacks', status: 'paid', upi_ref: '412345678901', upi_app: 'gpay', created_at: d(0) },
  { attempt_id: 'a2', member_id: 'm4', method: 'upi_id', payee_name: 'Fresh Mart', payee_upi: 'fresh@ybl', amount: 82000, category: 'Grocery', status: 'paid', created_at: d(-1) },
  { attempt_id: 'a3', member_id: 'm4', method: 'mobile', payee_mobile: '9876543210', amount: 30000, category: 'Uncategorised', status: 'pending', created_at: d(-2) },
  { attempt_id: 'a4', member_id: 'm4', method: 'upi_id', payee_name: '<img src=x onerror=alert(2)>', payee_upi: 'x@ok', amount: 1000, category: 'Other', status: 'failed', created_at: d(-3) }];
const dash = { limit: 100000, next_limit: 200000, status: 'active', loan: { id: 5, status: 'active', principal: 100000, due_date: d(10), owed: 80000, late_due: 0 }, loans_taken: 3, loans_closed: 2, closed_on_time: 2,
  fund: { enabled: true, invested: 400000, active: 1, interest_earned: 8900, interest_month: 263, interest_paid: 4932, next_payout: d(17), next_maturity: d(140) },
  pay: { month_spent: 86500, top_category: 'Grocery', pending: 1, last: [{ payee_name: 'Chai Point', amount: 4500, category: 'Snacks', created_at: d(0) }] },
  limit_history: [{ old: 100000, new: 200000, reason: 'growth', at: d(-60) }, { old: 200000, new: 100000, reason: 'override', at: d(-20) }] };
const AGR = '## Parties\nServer agreement text <b>not html</b>\n\n' + Array.from({ length: 30 }, (_, i) => '## Section ' + i + '\nClause ' + i + ' of the server agreement.').join('\n\n');
const rpc = { loan_agreement: AGR, fund_agreement: AGR, member_dashboard: dash, owner_info: { name: 'Owner', upi_id: 'o@upi' }, fund_summary: { pool: 900000, free: 700000, revenue: 5000, ceiling: 100000, outstanding: 300000, fees: 5000, late_fees: 0, funds: 400000, fund_due: 102945, fund_interest_paid: 4932 }, is_owner_email: false };

const cases = [['signed out', { uid: null }], ['new google user (join screen)', { uid: 'new' }], ['owner email, not claimed', { uid: 'new', ownerMail: true }],
  ['legacy profile without mobile', { uid: 'm4', nomob: true }], ['owner', { uid: 'o' }], ...members.map(m => ['member in ' + m.id + ' / ' + loans[+m.id.slice(1)].status, { uid: m.id }]),
  ['owner with empty data', { uid: 'o', empty: true }], ['member, no loans at all', { uid: 'm4', empty: true }]];

const AXE = process.env.AXE || '';  // path to axe.min.js (npm i axe-core) to run accessibility checks
const SHOTS = process.env.SHOTS || '';  // folder for screenshots of every screen at 390px
const axeSeen = {};
(async () => {
  const br = await chromium.launch(); let total = 0, bad = 0;
  for (const vp of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) for (const [name, c] of cases.filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY))) {
    const t = JSON.parse(JSON.stringify(base)); if (c.nomob) t.profiles.find(p => p.id === c.uid).mobile = null;
    if (c.empty) { for (const k of ['loans', 'repayments', 'late_fees', 'notifications', 'ledger_entries', 'audit_log', 'invites', 'funds', 'fund_payouts', 'fund_accruals', 'pay_transactions']) t[k] = []; t.profiles = t.profiles.filter(p => p.id === c.uid || p.role === 'owner') }
    if (c.uid === 'new') t.profiles = t.profiles.filter(p => p.id !== 'new');
    const pg = await br.newPage({ viewport: vp, deviceScaleFactor: 1, reducedMotion: 'reduce', serviceWorkers: 'block' }); const errs = [];
    pg.on('pageerror', e => errs.push('pageerror: ' + e.message)); pg.on('console', m => { if (m.type() === 'error' && !/favicon|sw\.js|404/.test(m.text())) errs.push('console: ' + m.text()) });
    pg.on('dialog', dl => { errs.push('XSS dialog fired: ' + dl.message()); dl.dismiss() });
    await pg.route('**/vendor/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: FAKE({ uid: c.uid, tables: t, rpc: { ...rpc, is_owner_email: !!c.ownerMail, member_dashboard: c.empty ? { ...dash, loan: null, loans_taken: 0, loans_closed: 0, closed_on_time: 0, pay: { month_spent: 0, pending: 0, last: [] }, fund: { enabled: true, invested: 0, interest_earned: 0 }, limit_history: [] } : dash } }) }));
    await pg.route('upi://**', r => r.abort()).catch(() => {});
    await pg.goto('http://localhost:8765/'); await pg.waitForTimeout(400);
    const check = async (label) => {
      if (await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) errs.push('horizontal overflow on ' + label);
      if (await pg.evaluate(() => /\bbonds?\b/i.test(document.body.innerText))) errs.push('the word "bond" is visible on ' + label);
      if (AXE && vp.width === 390) { await pg.addScriptTag({ path: AXE }).catch(() => {});
        const v = await pg.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.filter(x => ['serious', 'critical'].includes(x.impact)).map(x => x.id + ': ' + x.nodes.length + ' (' + x.nodes[0].target.join(' ') + ')'));
        if(process.env.AXEDETAIL){const det=await pg.evaluate(async()=>(await axe.run(document,{runOnly:['color-contrast']})).violations.flatMap(x=>x.nodes.map(n=>n.target.join(' ')+' :: '+(n.any[0]&&n.any[0].message||'').slice(0,90))));det.forEach(x=>console.log('   CC '+name+'/'+label+' '+x))}
        v.forEach(x => { const k = x.split(':')[0]; (axeSeen[k] = axeSeen[k] || []).push(name + ' / ' + label + ' — ' + x) }) }
      if (SHOTS && vp.width === 390) await pg.screenshot({ path: `${SHOTS}/${(name + '-' + label).replace(/\W+/g, '_')}.png`, fullPage: true });
    };
    const tabs = await pg.$$eval('#nav [data-t]', a => [...new Set(a.map(x => x.dataset.t))]);
    if (!tabs.length) await check('screen');
    for (const tb of tabs) { await pg.click(`#nav [data-t="${tb}"]`).catch(e => errs.push('click ' + tb + ': ' + e.message.split('\n')[0])); await pg.waitForTimeout(120);
      for (const id of ['amt', 'ra', 'bamt', 'bw1']) if (await pg.$('#' + id + ':visible')) { await pg.fill('#' + id, '123.45'); await pg.fill('#' + id, '-5'); await pg.fill('#' + id, '') }
      for (const sel of ['[data-lf="pool"]', '[data-lf="all"]', '[data-chip]', '[data-mf="overdue"]', '[data-mf="all"]', '[data-hf="closed"]', '[data-hf="all"]']) if (await pg.$(sel + ':visible')) await pg.click(sel + ':visible').catch(() => {});
      await check(tb);
    }
    // member: late-fee-only payment
    if (c.uid === 'm11') { await pg.click('#nav [data-t="loans"]'); const btn = await pg.$('[data-a="payupi"]'); if (!btn) errs.push('no pay button for late-fee-only loan');
      else { await btn.click().catch(() => {}); await pg.waitForTimeout(200); const tx = await pg.textContent('#app'); if (!/Pay ₹4(?!\d)/.test(tx)) errs.push('late-fee-only pay step not shown');
        if (!(await pg.$eval('[data-a="submit_repayment"]', b => b.disabled))) errs.push('submit enabled without UTR');
        await pg.fill('#utr', '123456789012'); if (await pg.$eval('[data-a="submit_repayment"]', b => b.disabled)) errs.push('submit still disabled with 12-digit UTR') } }
    // member: agreement reader unlocks signing only at the end
    if (c.uid === 'm2') { await pg.click('#nav [data-t="dash"]'); await pg.click('[data-a="readopen"]'); await pg.waitForTimeout(150);
      if (!(await pg.$('#modal-agreement'))) errs.push('agreement reader did not open');
      else { const at = await pg.$eval('#agr', e => [e.textContent, [...e.querySelectorAll('b')].filter(b => b.textContent === 'not html').length]);
        if (!at[0].includes('Clause 29 of the server agreement') || !at[0].includes('<b>not html</b>') || at[1]) errs.push('agreement reader does not show the escaped server text: '+JSON.stringify([at[0].slice(0,120),at[0].slice(-60),at[1]]));
        if (!(await pg.$eval('#signb', b => b.disabled))) errs.push('sign enabled before reading');
        await pg.$eval('#agr', e => { e.scrollTop = e.scrollHeight; e.dispatchEvent(new Event('scroll')) }); await pg.waitForTimeout(100);
        if (await pg.$eval('#signb', b => b.disabled)) errs.push('sign still disabled at the end'); await check('agreement'); await pg.keyboard.press('Escape') } }
    // member with no loan: request -> review sheet
    if (c.uid === 'm4' && c.empty) { await pg.click('#nav [data-t="loans"]'); await pg.fill('#amt', '600'); await pg.click('[data-a="request_loan"]'); await pg.waitForTimeout(100);
      if (!(await pg.$('#modal-cf'))) errs.push('request review sheet missing'); else { await check('request-sheet'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(50); if (await pg.$('#modal-cf')) errs.push('Escape did not close sheet') } }
    // owner: guard rails
    if (c.uid === 'o' && !c.empty) { await pg.click('#nav [data-t="inbox"]');
      const mp = '[data-a="mark_paid"][data-id="4"]'; if (!(await pg.$eval(mp, b => b.disabled))) errs.push('mark paid enabled without UTR');
      await pg.fill('#u4', '1234 5678 9012'); if (!(await pg.$eval(mp, b => b.disabled))) errs.push('mark paid enabled without checkbox');
      await pg.check('#k4'); if (await pg.$eval(mp, b => b.disabled)) errs.push('mark paid still disabled'); await pg.click(mp); await pg.waitForTimeout(80);
      if (!(await pg.$('#modal-cf'))) errs.push('mark paid sheet missing'); else { await check('markpaid-sheet'); await pg.click('#modal-cf [data-x]') }
      const cr = '[data-a="confirm_repayment"][data-id="2"]'; if (!(await pg.$eval(cr, b => b.disabled))) errs.push('confirm enabled before ticks');
      for (const k of ['ca2', 'cs2', 'cu2']) await pg.check('#' + k); if (await pg.$eval(cr, b => b.disabled)) errs.push('confirm still disabled after ticks');
      await pg.click('#nav [data-t="settings"]'); await pg.fill('#s_fee_rate_bps', '6'); await pg.click('[data-a="saverules"]'); await pg.waitForTimeout(80);
      const sh = await pg.$('#modal-cf'); if (!sh || !/5% → 6%/.test(await sh.textContent())) errs.push('settings diff sheet missing or wrong'); else { await check('settings-diff'); await pg.keyboard.press('Escape') } }
    // funds: new fund -> agreement (signing locked until read) -> invest_fund called with a SHA-256 fingerprint
    if (c.uid === 'm7') { await pg.click('#nav [data-t="save"]'); await pg.fill('#bamt', '1000'); await pg.click('[data-bt="12"]');
      const box = await pg.textContent('#app'); if (!/₹10 /.test(box.replace(/\s+/g, ' ')) && !box.includes('₹10')) errs.push('fund monthly interest preview wrong');
      if (!box.includes('₹120')) errs.push('fund 12-month interest preview wrong (expected ₹120)');
      await pg.click('[data-a="fundread"]'); await pg.waitForTimeout(150);
      if (!(await pg.$('#modal-agreement'))) errs.push('fund agreement did not open');
      else { if (!(await pg.$eval('#signb', b => b.disabled))) errs.push('fund sign enabled before reading');
        if (!/12 months/.test(await pg.textContent('#modal-agreement'))) errs.push('fund agreement does not show the tenure');
        await pg.$eval('#agr', e => { e.scrollTop = e.scrollHeight; e.dispatchEvent(new Event('scroll')) }); await pg.waitForTimeout(100);
        if (await pg.$eval('#signb', b => b.disabled)) errs.push('fund sign still disabled at the end'); await check('fund-agreement');
        await pg.click('#signb'); await pg.waitForTimeout(300);
        const call = (await pg.evaluate(() => window.__rpc || [])).find(x => x[0] === 'invest_fund');
        if (!call || call[1].txt !== AGR) errs.push('invest_fund did not sign the server agreement text');
        if (!call || call[1].amt !== 100000 || call[1].months !== 12 || !/^[0-9a-f]{64}$/.test(call[1].h)) errs.push('invest_fund not called correctly: ' + JSON.stringify(call && { ...call[1], txt: undefined })) } }
    // funds: pay with UTR (submit locked until 12 digits)
    if (c.uid === 'm3') { await pg.click('#nav [data-t="save"]', { timeout: 3000 }).catch(e => errs.push('no Funds tab: ' + e.message.split('\n')[0])); const sb = '[data-a="submit_fund_payment"][data-id="2"]';
      if (!(await pg.$(sb))) errs.push('fund pay step missing'); else { if (!(await pg.$eval(sb, b => b.disabled))) errs.push('fund submit enabled without UTR');
        await pg.fill('#bu2', '123456789012'); if (await pg.$eval(sb, b => b.disabled)) errs.push('fund submit still disabled'); } }
    // funds: early withdrawal sheet shows the 1% fee on the amount withdrawn
    if (c.uid === 'm4' && !c.empty && !c.nomob) { await pg.click('#nav [data-t="save"]'); await pg.click('summary:has-text("Withdraw early")'); await pg.fill('#bw1', '1000');
      await pg.click('[data-a="withdraw_fund"][data-id="1"]'); await pg.waitForTimeout(100); const sh = await pg.$('#modal-cf');
      if (!sh || !/− ₹10(?!\d)/.test(await sh.textContent()) || !/₹990/.test(await sh.textContent())) errs.push('withdraw sheet missing or fee wrong'); else { await check('fund-withdraw'); await pg.keyboard.press('Escape') }
      await pg.fill('#bw1', '3950'); await pg.click('[data-a="withdraw_fund"][data-id="1"]'); await pg.waitForTimeout(80); if (await pg.$('#modal-cf')) errs.push('withdraw leaving less than ₹100 was allowed') }
    // owner: fund confirm needs 3 ticks; fund payout needs UTR + tick
    if (c.uid === 'o' && !c.empty) { await pg.click('#nav [data-t="inbox"]'); const cb = '[data-a="confirm_fund_payment"][data-id="3"]';
      if (!(await pg.$(cb))) errs.push('fund confirm card missing'); else { if (!(await pg.$eval(cb, b => b.disabled))) errs.push('fund confirm enabled before ticks');
        for (const k of ['bca3', 'bcs3', 'bcu3']) await pg.check('#' + k); if (await pg.$eval(cb, b => b.disabled)) errs.push('fund confirm still disabled') }
      const mp = '[data-a="mark_fund_payout_paid"][data-id="2"]';
      if (!(await pg.$(mp))) errs.push('fund payout card missing'); else { if (!(await pg.$eval(mp, b => b.disabled))) errs.push('fund payout enabled without UTR');
        await pg.fill('#pu2', '123456789012'); await pg.check('#pk2'); if (await pg.$eval(mp, b => b.disabled)) errs.push('fund payout still disabled');
        await pg.click(mp); await pg.waitForTimeout(80); const sh = await pg.$('#modal-cf'); if (!sh || !/₹990/.test(await sh.textContent())) errs.push('fund payout sheet wrong'); else { await check('fund-payout-sheet'); await pg.click('#modal-cf [data-x]') } } }
    // members: four tabs, Profile from the avatar (no tab highlighted), back arrow, Loans history
    if (/^m\d+$/.test(c.uid || '') && !c.nomob) {
      const labels = await pg.$$eval('#nav button', b => b.map(x => x.textContent.trim()));
      if (labels.join('|') !== 'Dashboard|Pay|Save|Loans') errs.push('member tabs are ' + labels.join(', '));
      await pg.click('#pinb'); await pg.waitForTimeout(100);
      if ((await pg.textContent('#hn')) !== 'Profile') errs.push('avatar did not open Profile'); else { await check('profile'); if (await pg.$('#nav button.on')) errs.push('a tab is highlighted on Profile');
        await pg.click('#avw [data-t]'); await pg.waitForTimeout(80); if ((await pg.textContent('#hn')) !== 'Dashboard') errs.push('back arrow did not return to Dashboard') }
      await pg.click('#nav [data-t="loans"]'); await pg.click('[data-ls="history"]'); await pg.waitForTimeout(80); if (!(await pg.$('[data-ls="history"].on'))) errs.push('Loans history section did not open'); else await check('loans-history');
      await pg.click('[data-ls="current"]');
      await pg.click('#nav [data-t="dash"]'); const dt = await pg.textContent('#app'); if (!/Borrowing/.test(dt) || !/Limit growth/.test(dt) || !/Spending this month/.test(dt)) errs.push('Dashboard sections missing') }
    // Pay: QR parsing, fixed-amount QR, review sheet, attempt saved before redirect, return sheet, categories, validation, filters
    if (c.uid === 'm4' && !c.empty && !c.nomob) { await pg.click('#nav [data-t="pay"]');
      const r = await pg.evaluate(() => [payParse('upi://pay?pa=shop@okaxis&pn=Shop&am=120.50&cu=INR&tr=T1'), payParse('upi://pay?pa=shop@okaxis&pn=Shop'), payParse('https://evil.example'), payParse('upi://pay?pa=bad&am=1'), payParse('upi://pay?pa=a1@ok&am=-3'), payParse('upi://pay?pa=a1@ok&cu=USD')]);
      if (!(r[0].am === 12050 && r[0].tr === 'T1' && r[1].am === null && r.slice(2).every(x => typeof x === 'string'))) errs.push('QR parsing wrong: ' + JSON.stringify(r));
      await pg.evaluate(() => payScanned('upi://pay?pa=shop@okaxis&pn=Corner%20Shop&am=120.50&cu=INR')); await pg.waitForTimeout(100);
      if (!(await pg.$eval('#py-a', i => i.readOnly && i.value === '120.5'))) errs.push('QR amount not fixed in the form');
      await pg.click('[data-a="pay_go"]'); await pg.waitForTimeout(100); const sh = await pg.$('#modal-cf');
      if (!sh || !/Corner Shop/.test(await sh.textContent()) || !/₹120\.50/.test(await sh.textContent())) errs.push('pay review sheet wrong'); else { await check('pay-review');
        await pg.click('[data-papp="any"]'); await pg.click('#modal-cf [data-ok]'); await pg.waitForTimeout(700);
        const att = await pg.evaluate(() => JSON.parse(localStorage.getItem('emerger-pay:m4') || '[]'));
        if (!att.length || att[0].amount !== 12050 || att[0].method !== 'qr' || !att[0].aid) errs.push('attempt not saved before redirect: ' + JSON.stringify(att));
        await pg.evaluate(() => payReturned()); await pg.waitForTimeout(100);
        if (!(await pg.$('#modal-pay'))) errs.push('result sheet did not open on return'); else {
          if (!(await pg.$eval('#psave', b => b.disabled))) errs.push('save enabled before choosing a result'); await check('pay-result');
          await pg.click('[data-pst="paid"]'); if ((await pg.$$('[data-pcat]')).length !== 5) errs.push('result sheet does not show the 5 categories'); await pg.click('[data-pcat="Food"]'); await pg.click('#psave'); await pg.waitForTimeout(400);
          const calls = await pg.evaluate(() => (window.__rpc || []).map(x => x[0]));
          for (const k of ['pay_start_attempt', 'pay_record_result', 'pay_set_category']) if (!calls.includes(k)) errs.push('missing call ' + k);
          await pg.evaluate(() => payReturned()); await pg.waitForTimeout(80); if (await pg.$('#modal-pay')) errs.push('result sheet opened twice for one payment') } }
      await pg.click('[data-a="pay_upi"]'); await pg.fill('#py-u', 'nope'); await pg.fill('#py-a', '10'); await pg.click('[data-a="pay_go"]'); await pg.waitForTimeout(80); if (await pg.$('#modal-cf')) errs.push('invalid UPI ID reached review');
      await pg.click('[data-a="pay_mobile"]'); await pg.fill('#py-m', '12345'); await pg.fill('#py-a', '10'); await pg.click('[data-a="pay_go"]'); await pg.waitForTimeout(80); if (await pg.$('#modal-cf')) errs.push('invalid mobile reached review');
      await pg.click('[data-a="pay_close"]'); await pg.selectOption('#pfs', 'failed'); await pg.waitForTimeout(80); let n = await pg.$$eval('#app details.hist', x => x.length); if (n !== 1) errs.push('status filter shows ' + n);
      await pg.selectOption('#pfs', 'all'); await pg.fill('#pq', 'fresh'); await pg.waitForTimeout(80); n = await pg.$$eval('#app details.hist', x => x.length); if (n !== 1) errs.push('search shows ' + n);
      await pg.fill('#pq', ''); await check('pay-ledger');
      // categories: 5 to start; add, rename and remove are kept
      await pg.evaluate(() => { const d = [...document.querySelectorAll('details')].find(x => /Edit categories/.test(x.querySelector('summary').textContent)); if (d) d.open = true }); if ((await pg.$$('[id^="pce"]')).length !== 5) errs.push('not 5 starting categories');
      await pg.fill('#pcadd', 'Gym'); await pg.click('[data-a="pcat_add"]'); await pg.waitForTimeout(80);
      await pg.evaluate(() => { const d = [...document.querySelectorAll('details')].find(x => /Edit categories/.test(x.querySelector('summary').textContent)); if (d) d.open = true }); await pg.fill('#pce0', 'Eating out'); await pg.click('[data-a="pcat_ren"][data-i="0"]'); await pg.waitForTimeout(80);
      await pg.evaluate(() => { const d = [...document.querySelectorAll('details')].find(x => /Edit categories/.test(x.querySelector('summary').textContent)); if (d) d.open = true }); await pg.click('[data-a="pcat_del"][data-i="1"]'); await pg.waitForTimeout(80);
      const cats = await pg.evaluate(() => JSON.parse(localStorage.getItem('emerger-pcats:m4') || '[]'));
      if (cats.join('|') !== 'Eating out|Travel|Bills|Shopping|Gym') errs.push('category edits wrong: ' + cats.join(', '));
      // a payment left unconfirmed is asked about again after the app restarts
      await pg.evaluate(() => localStorage.setItem('emerger-pay:m4', JSON.stringify([{ aid: 'r1', method: 'upi_id', payee_upi: 'bus@ok', amount: 2000, at: new Date().toISOString(), synced: true }])));
      await pg.reload(); await pg.waitForSelector('#nav button', { timeout: 5000 }).catch(() => {}); await pg.waitForTimeout(900); if (!(await pg.$('#modal-pay'))) errs.push('pending payment not asked about after restart '); else await pg.keyboard.press('Escape') }
    { const bad = await pg.$$eval('a[href^="upi:"],a[href^="tez:"],a[href^="phonepe:"],a[href^="paytmmp:"]', a => a.length); if (bad) errs.push(bad + ' pre-filled UPI link(s) to a person (UPI apps block these)') }
    if (c.uid === 'm11') { await pg.click('#nav [data-t="loans"]'); await pg.waitForTimeout(80); const b = await pg.$('[data-upiapp="any"]'); if (!b) errs.push('no UPI app buttons on the repay step'); else { await b.click(); await pg.waitForTimeout(150); if (!/opens with the payee and ₹4.00 filled in/.test(await pg.textContent('#banner-zone'))) errs.push('UPI app button did not hand over') }
      // a person's link opens the app with the UPI ID and name filled in, never the amount (UPI apps block that)
      // Google Pay refuses a person's link that carries the amount, so it is left out there; other apps get it;
      // an app marked "refused" is opened without the amount afterwards
      const links = await pg.evaluate(() => { const a = [upiPersonLink('gpay', 'owner@okhdfcbank', 'Owner Name', 'EMerger repay loan #5', '4.00'), upiPersonLink('phonepe', 'a@ybl', '', '', '12.50'), upiPersonLink('any', 'b@ok', 'B', '', '1.00')];
        setNoAmount('phonepe', true); a.push(upiPersonLink('phonepe', 'a@ybl', '', '', '12.50')); setNoAmount('phonepe', false); return a });
      if (!links[0].startsWith('tez://upi/pay?pa=owner@okhdfcbank&pn=Owner%20Name&cu=INR') || /[?&]am=/.test(links[0]) || !links[1].startsWith('phonepe://pay?pa=a@ybl&pn=a%40ybl&am=12.50&cu=INR') ||
        !/upi:\/\/pay\?pa=b@ok&pn=B&am=1\.00/.test(links[2]) || /[?&]am=/.test(links[3])) errs.push('person UPI links wrong: ' + links.join(' | ')) }
    // Save shows "Coming soon" when the owner has Emerger Fund off
    if (c.uid === 'm6') { await pg.evaluate(() => { D.set.funds_enabled = 0; tab = 'save'; draw() }); if (!/Coming soon/.test(await pg.textContent('#app'))) errs.push('Save not "Coming soon" with Fund off') }
    if (await pg.$('#bell:visible')) { await pg.click('#bell'); await pg.waitForTimeout(100); await check('notifications'); await pg.keyboard.press('Escape') }
    total++; if (errs.length) bad++;
    console.log((errs.length ? 'FAIL ' : 'PASS ') + vp.width + 'px  ' + name + (errs.length ? '\n   ' + [...new Set(errs)].join('\n   ') : ''));
    await pg.close();
  }
  console.log(`\nUI cases: ${total}, with errors: ${bad}`);
  if (AXE) { const k = Object.keys(axeSeen); console.log('axe serious/critical rules failing: ' + (k.length ? '' : 'none')); k.forEach(r => console.log('  ' + r + ' x' + axeSeen[r].length + '\n    e.g. ' + axeSeen[r][0])) }
  await br.close(); srv.close();
})();
