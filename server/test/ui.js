// End-to-end UI test: real Express API + MongoDB + built React app, driven by Playwright (Chromium).
// Seeds every loan state, opens each screen at 4 widths, fails on console errors, and runs key flows.
// Usage: (cd client && npm run build) && MONGODB_URI=... node test/ui.js
// Optional: AXE=/path/to/axe.min.js (accessibility check), SHOTS=/dir (screenshots)
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.OWNER_EMAIL = 'owner@example.test';
const { chromium } = require('playwright');
const M = require('../src/models');
const auth = require('../src/auth');
const clock = require('../src/lib/clock');
const { createApp } = require('../src/app');

const AGREEMENT = 'LOAN AGREEMENT. ' + 'The borrower agrees to repay the principal on or before the due date. '.repeat(6);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
let BASE; const users = {};
const user = (name, email) => { const sub = crypto.randomUUID(); users[name] = { sub, token: auth.sign(sub, (email || name + '@x.test').toLowerCase()) }; };
async function call(who, fn, args = {}) {
  const r = await fetch(BASE + '/api/rpc/' + fn, { method: 'POST', headers: { 'content-type': 'application/json', cookie: auth.COOKIE + '=' + users[who].token }, body: JSON.stringify(args) });
  const j = await r.json(); if (!r.ok) throw new Error(fn + ': ' + j.error); return j.data;
}
const daily = () => require('../src/services/actions').call('daily_job', { system: true });

async function seed() {
  user('owner', process.env.OWNER_EMAIL); await call('owner', 'claim_owner', { nm: 'Asha Owner', upi: 'asha@okbank', mob: '9000000000' });
  await call('owner', 'owner_cash', { kind: 'topup', amt: 2000000 });
  const names = ['Ravi Kumar', 'Meena Iyer', 'Arjun Das', 'Priya Nair', 'Kiran Rao', 'Sita Menon', 'Vijay Shah', 'Lata Bose', '<img src=x onerror=alert(1)>'];
  for (const [i, n] of names.entries()) {
    user('m' + i); const code = await call('owner', 'create_invite');
    await call('m' + i, 'join_app', { ic: code, nm: n, upi: 'm' + i + '@upi', mob: String(9100000000 + i) });
  }
  // m0 pending approval, m1 awaiting signature, m2 awaiting payout, m3 active with partial repayment, m4 overdue with late fees + pending repayment
  // m5 closed on time (limit raised), m6 rejected, m7 no loans, m8 (xss name) active
  await call('m0', 'request_loan', { amt: 90000 });
  await call('m1', 'request_loan', { amt: 50000 });
  const l2 = await call('m2', 'request_loan', { amt: 50000 }); await call('m2', 'sign_loan', { lid: l2, txt: AGREEMENT, h: sha(AGREEMENT) });
  const full = async (who, amt) => { const lid = await call(who, 'request_loan', { amt }); await call(who, 'sign_loan', { lid, txt: AGREEMENT, h: sha(AGREEMENT) }); await call('owner', 'mark_paid', { lid, utr: '123456789012' }); return lid; };
  const l3 = await full('m3', 50000); await call('m3', 'submit_repayment', { lid: l3, pa: 20000, utr: '111122223333' });
  await call('owner', 'confirm_repayment', { rid: (await M.Repayment.findOne({ loan_id: l3 }).lean())._id });
  const l5 = await full('m5', 50000); await call('m5', 'submit_repayment', { lid: l5, pa: 50000, utr: '555566667777' });
  await call('owner', 'confirm_repayment', { rid: (await M.Repayment.findOne({ loan_id: l5 }).lean())._id });
  const l6 = await call('m6', 'request_loan', { amt: 80000 }); await call('owner', 'reject_loan', { lid: l6 });
  await full('m8', 50000);
  const l4 = await full('m4', 50000);
  await M.Loan.updateOne({ _id: l4 }, { due_date: clock.addDays(clock.today(), -10) }); await daily();
  await call('m4', 'submit_repayment', { lid: l4, pa: 10000, utr: '444455556666' });
  await call('owner', 'update_setting', { k: 'grace_days', v: 7 });
}

const CASES = [
  ['signed out', null, ['/']],
  ['new Google user (join)', 'newbie', ['/']],
  ['owner', 'owner', ['inbox', 'members', 'pool', 'reports', 'settings']],
  ...['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'].map(m => ['member ' + m, m, ['home', 'loan', 'history', 'profile']]),
];
const VIEWPORTS = [[360, 640], [390, 844], [768, 1024], [1280, 800]];
const TABS = { inbox: 'Inbox', members: 'Members', pool: 'Pool', reports: 'Reports', settings: 'More', home: 'Home', loan: 'Loan', history: 'History', profile: 'Profile' };

(async () => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27027/emerger_ui?replicaSet=rs0&directConnection=true';
  await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await M.init();
  const dist = path.join(__dirname, '../../client/dist');
  if (!fs.existsSync(dist)) throw new Error('Build the client first: cd client && npm run build');
  const srv = createApp({ clientDir: dist, limits: false }).listen(0); BASE = 'http://127.0.0.1:' + srv.address().port;
  await seed(); user('newbie');
  const axe = process.env.AXE && fs.readFileSync(process.env.AXE, 'utf8'), SHOTS = process.env.SHOTS;
  const b = await chromium.launch();
  let n = 0, bad = 0; const axeFail = new Set();
  const ctxFor = async (who, vp) => {
    const c = await b.newContext({ viewport: { width: vp[0], height: vp[1] }, reducedMotion: 'reduce', serviceWorkers: 'block', bypassCSP: !!process.env.AXE });
    if (who) await c.addCookies([{ name: auth.COOKIE, value: users[who].token, url: BASE }]);
    return c;
  };
  const watch = (p, errs) => { p.on('pageerror', e => errs.push('pageerror: ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/favicon|401/.test(m.text())) errs.push('console: ' + m.text()); }); p.on('dialog', d => { errs.push('dialog (XSS?): ' + d.message()); d.dismiss(); }); };
  const check = async (p, tag, errs) => {
    if (axe) {
      await p.addScriptTag({ content: axe });
      const r = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id + ' (' + v.nodes[0].target.join(' ') + ')'));
      r.forEach(x => axeFail.add(x + ' @ ' + tag));
    }
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, tag.replace(/\W+/g, '_') + '.png'), fullPage: true });
  };
  for (const vp of VIEWPORTS) for (const [name, who, tabs] of CASES) {
    n++; const errs = []; const c = await ctxFor(who, vp); const p = await c.newPage(); watch(p, errs);
    try {
      await p.goto(BASE + '/'); await p.waitForSelector('#app > *:not(.skw)', { timeout: 8000 });
      for (const t of tabs) {
        if (t !== '/') { await p.click(`#nav button:has-text("${TABS[t]}")`); await p.waitForTimeout(150); }
        if (vp[0] === 390) await check(p, name + '_' + t, errs);
      }
      if (who && who !== 'newbie') { await p.click('#top .cb[aria-label^="Notifications"]'); await p.waitForSelector('#modal-nt'); await p.keyboard.press('Escape'); }
    } catch (e) { errs.push(e.message.split('\n')[0]); }
    await c.close();
    if (errs.length) bad++;
    console.log(`${errs.length ? 'FAIL' : 'PASS'} ${vp[0]}px  ${name}` + (errs.length ? '\n   ' + errs.join('\n   ') : ''));
  }

  // ---- interaction flows (390px)
  const flow = async (name, who, f) => {
    n++; const errs = []; const c = await ctxFor(who, [390, 844]); const p = await c.newPage(); watch(p, errs);
    try { await p.goto(BASE + '/'); await p.waitForSelector('#app > *:not(.skw)'); await f(p, errs); } catch (e) { errs.push(e.message.split('\n')[0]); }
    await c.close(); if (errs.length) bad++;
    console.log(`${errs.length ? 'FAIL' : 'PASS'} flow  ${name}` + (errs.length ? '\n   ' + errs.join('\n   ') : ''));
  };
  const expect = (c, m) => { if (!c) throw new Error(m); };
  await flow('member m7 requests a loan through the review sheet', 'm7', async p => {
    await p.fill('#amt', '500'); expect(await p.textContent('.box'), 'no preview');
    expect((await p.textContent('.box')).includes('₹475'), 'fee preview wrong');
    await p.click('button:has-text("Continue")'); await p.waitForSelector('#modal-cf'); await p.keyboard.press('Escape');
    expect(!(await p.$('#modal-cf')), 'Escape did not close'); await p.click('button:has-text("Continue")');
    await p.click('#modal-cf [data-ok]'); await p.waitForSelector('text=Ready to sign', { timeout: 5000 });
  });
  await flow('member m1 signs: locked until scrolled to the end', 'm1', async p => {
    await p.click('button:has-text("Read and sign agreement")'); await p.waitForSelector('#agr');
    expect(await p.isDisabled('#signb'), 'sign enabled before reading');
    await p.$eval('#agr', e => { e.scrollTop = e.scrollHeight; }); await p.waitForTimeout(200);
    expect(!(await p.isDisabled('#signb')), 'sign still locked at end'); await p.click('#signb');
    await p.waitForSelector('text=Owner is sending', { timeout: 5000 });
    const l = await M.Loan.findOne({ member_id: (await M.Profile.findOne({ google_sub: users.m1.sub }))._id }).lean();
    expect(l.status === 'awaiting_payout' && l.agreement_hash && l.agreement_hash === sha(l.agreement_text), 'signature not stored');
  });
  await flow('member m3 repays: UTR gating then pending card', 'm3', async p => {
    await p.click('#nav button:has-text("Loan")'); await p.fill('#ra', '100');
    await p.evaluate(() => { window.__href = null; }); // the UPI deep link would leave the page; block it
    await p.route('upi://**', r => r.abort());
    await p.click('button:has-text("Pay in UPI app")').catch(() => {});
    await p.waitForSelector('#utr'); expect(await p.isDisabled('button:has-text("I have paid, submit")'), 'submit enabled without UTR');
    await p.fill('#utr', '9876 5432 1098'); expect(!(await p.isDisabled('button:has-text("I have paid, submit")')), 'submit still disabled');
    await p.click('button:has-text("I have paid, submit")'); await p.waitForSelector('text=Waiting for the owner to confirm', { timeout: 5000 });
  });
  await flow('owner marks payout paid: needs UTR + tick, then sheet', 'owner', async p => {
    const btn = '.dc:has-text("Pay out") button:has-text("Mark as paid")';
    expect(await p.isDisabled(btn), 'enabled without UTR');
    await p.fill('.dc:has-text("Pay out") input.mono', '123412341234'); expect(await p.isDisabled(btn), 'enabled without tick');
    await p.check('.dc:has-text("Pay out") input[type=checkbox]'); expect(!(await p.isDisabled(btn)), 'still disabled');
    await p.click(btn); await p.waitForSelector('#modal-cf:has-text("UTR")'); await p.click('#modal-cf [data-ok]');
    await p.waitForSelector('text=Marked as paid', { timeout: 5000 });
  });
  await flow('owner confirms repayment only after 3 ticks', 'owner', async p => {
    const card = '.dc:has-text("Confirm")'; await p.waitForSelector(card);
    const btn = card + ' .two button:has-text("Confirm")';
    expect(await p.isDisabled(btn), 'enabled before ticks');
    for (const cb of await p.$$(card + ' input[type=checkbox]')) await cb.check();
    expect(!(await p.isDisabled(btn)), 'still disabled'); await p.click(btn); await p.waitForSelector('#modal-cf'); await p.click('#modal-cf [data-ok]');
    await p.waitForSelector('text=Repayment confirmed', { timeout: 5000 });
  });
  await flow('owner settings: diff sheet "5% → 6%" and save', 'owner', async p => {
    await p.click('#nav button:has-text("More")'); await p.fill('#s_fee_rate_bps', '6');
    expect((await p.textContent('#sh_fee_rate_bps')).includes('₹60'), 'helper not live');
    await p.click('button:has-text("Review changes")'); await p.waitForSelector('#modal-cf');
    expect((await p.textContent('#modal-cf')).includes('5% → 6%'), 'no diff'); await p.click('#modal-cf [data-ok]');
    await p.waitForSelector('text=Rules saved', { timeout: 5000 }); expect((await M.Setting.findById('fee_rate_bps').lean()).value === 600, 'not saved');
    await call('owner', 'update_setting', { k: 'fee_rate_bps', v: 500 });
  });
  await flow('owner invites, withdraw over free pool is blocked', 'owner', async p => {
    await p.click('#nav button:has-text("Members")'); await p.click('button:has-text("New code"), button:has-text("Create invite code")');
    await p.waitForSelector('text=Invite code created');
    await p.click('#nav button:has-text("Pool")'); await p.fill('#pa', '99999999'); await p.click('button:has-text("Withdraw")');
    await p.waitForSelector('text=Withdraw blocked');
  });
  await flow('PIN lock: set, lock, wrong PIN, unlock', 'm7', async (p, errs) => {
    await p.click('#nav button:has-text("Profile")'); await p.click('button:has-text("Set a PIN lock")'); await p.fill('#pin', '246810'); await p.click('button:has-text("Set PIN")');
    await p.waitForSelector('text=PIN saved'); await p.click('#top [aria-label="Lock app"]'); await p.waitForSelector('#modal-pin');
    for (const k of '111111') await p.click(`#modal-pin .pad button:text-is("${k}")`); await p.waitForSelector('text=tries left');
    for (const k of '246810') await p.click(`#modal-pin .pad button:text-is("${k}")`); await p.waitForSelector('#modal-pin', { state: 'detached', timeout: 15000 });
  });
  await flow('sign out returns to the sign-in screen', 'm6', async p => {
    await p.click('#nav button:has-text("Profile")'); await p.click('button:has-text("Sign out")'); await p.waitForSelector('text=Continue with Google');
    const r = await p.evaluate(async () => (await fetch('/api/state')).status); expect(r === 401, 'still signed in after sign out');
  });

  await b.close(); srv.close(); await mongoose.disconnect();
  console.log(`\nUI cases: ${n}, with errors: ${bad}`);
  if (axe) console.log('axe serious/critical: ' + (axeFail.size ? '\n  ' + [...axeFail].join('\n  ') : 'none'));
  process.exit(bad || axeFail.size ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
