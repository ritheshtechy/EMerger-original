// End-to-end UI test: real Express API + the Supabase SQL on Postgres + the built React app, in Chromium.
// Seeds every loan state, opens each screen at 4 widths, fails on console errors, and runs key flows.
// Sign-in is simulated by putting a Supabase session in the browser's storage; the server maps the
// test tokens to users (in production it asks Supabase Auth).
// Usage: (cd client && npm run build) && node test/ui.js     Optional: AXE=/path/axe.min.js SHOTS=/dir
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { Client } = require('pg');
const { chromium } = require('playwright');
const db = require('../src/db');
const { createApp } = require('../src/app');

const H = { host: process.env.PGHOST || '/var/tmp/pgsim', port: +(process.env.PGPORT || 5544), user: process.env.PGUSER || 'postgres' };
const OWNER_EMAIL = 'ritheshtechy@gmail.com';
const AGREEMENT = 'LOAN AGREEMENT. ' + 'The borrower agrees to repay the principal on or before the due date. '.repeat(6);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const TOKENS = new Map(), users = {};
let BASE, A;
const one = async (q, ...a) => { const r = (await A.query(q, a)).rows[0]; return r && r[Object.keys(r)[0]]; };
async function user(name, email) {
  const id = crypto.randomUUID(); email = email || name + '@x.test';
  await A.query('insert into auth.users values($1,$2)', [id, email]);
  const token = 'tok-' + crypto.randomBytes(16).toString('hex'); TOKENS.set(token, { id, email }); users[name] = { id, email, token };
}
async function call(who, fn, args = {}) {
  const r = await fetch(BASE + '/api/rpc/' + fn, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + users[who].token }, body: JSON.stringify(args) });
  const j = await r.json(); if (!r.ok) throw new Error(fn + ': ' + j.error); return j.data;
}
const daily = () => A.query('select daily_job()');

async function seed() {
  await user('owner', OWNER_EMAIL); await call('owner', 'claim_owner', { nm: 'Asha Owner', upi: 'asha@okbank', mob: '9000000000' });
  await call('owner', 'owner_cash', { kind: 'topup', amt: 2000000 });
  const names = ['Ravi Kumar', 'Meena Iyer', 'Arjun Das', 'Priya Nair', 'Kiran Rao', 'Sita Menon', 'Vijay Shah', 'Lata Bose', '<img src=x onerror=alert(1)>'];
  for (const [i, n] of names.entries()) {
    await user('m' + i); const code = await call('owner', 'create_invite');
    await call('m' + i, 'join_app', { ic: code, nm: n, upi: 'm' + i + '@upi', mob: String(9100000000 + i) });
  }
  // m0 pending approval, m1 awaiting signature, m2 awaiting payout, m3 active with partial repayment, m4 overdue with late fees + pending repayment
  // m5 closed on time (limit raised), m6 rejected, m7 no loans, m8 (xss name) active
  await call('m0', 'request_loan', { amt: 90000 });
  await call('m1', 'request_loan', { amt: 50000 });
  const l2 = await call('m2', 'request_loan', { amt: 50000 }); await call('m2', 'sign_loan', { lid: l2, txt: AGREEMENT, h: sha(AGREEMENT) });
  const full = async (who, amt) => { const lid = await call(who, 'request_loan', { amt }); await call(who, 'sign_loan', { lid, txt: AGREEMENT, h: sha(AGREEMENT) }); await call('owner', 'mark_paid', { lid, utr: '123456789012' }); return lid; };
  const lastRep = lid => one('select max(id) from repayments where loan_id=$1', lid);
  const l3 = await full('m3', 50000); await call('m3', 'submit_repayment', { lid: l3, pa: 20000, utr: '111122223333' });
  await call('owner', 'confirm_repayment', { rid: await lastRep(l3) });
  const l5 = await full('m5', 50000); await call('m5', 'submit_repayment', { lid: l5, pa: 50000, utr: '555566667777' });
  await call('owner', 'confirm_repayment', { rid: await lastRep(l5) });
  const l6 = await call('m6', 'request_loan', { amt: 80000 }); await call('owner', 'reject_loan', { lid: l6 });
  await full('m8', 50000);
  const l4 = await full('m4', 50000);
  await A.query('update loans set due_date=_today()-10 where id=$1', [l4]); await daily();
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
  execFileSync(path.join(__dirname, 'db/load.sh'), ['emerger_ui'], { env: { ...process.env, PGHOST: H.host, PGPORT: String(H.port), PGUSER: H.user }, stdio: 'ignore' });
  process.env.SUPABASE_DB_URL = `postgresql://${H.user}@localhost/emerger_ui?host=${encodeURIComponent(H.host)}&port=${H.port}`;
  process.env.SUPABASE_URL = 'http://127.0.0.1:59999'; process.env.SUPABASE_ANON_KEY = 'test-anon-key'; // Supabase itself is not reachable in tests
  A = new Client({ ...H, database: 'emerger_ui' }); await A.connect();
  const dist = path.join(__dirname, '../../client/dist');
  if (!fs.existsSync(dist)) throw new Error('Build the client first: cd client && npm run build');
  const srv = createApp({ clientDir: dist, limits: false, verify: async t => TOKENS.get(t) || null }).listen(0); BASE = 'http://127.0.0.1:' + srv.address().port;
  await seed(); await user('newbie');
  const axe = process.env.AXE && fs.readFileSync(process.env.AXE, 'utf8'), SHOTS = process.env.SHOTS;
  const b = await chromium.launch();
  let n = 0, bad = 0; const axeFail = new Set();
  const ctxFor = async (who, vp) => {
    const c = await b.newContext({ viewport: { width: vp[0], height: vp[1] }, reducedMotion: 'reduce', serviceWorkers: 'block', bypassCSP: !!process.env.AXE });
    if (who) {
      const u = users[who], session = { access_token: u.token, refresh_token: 'r-' + u.token, token_type: 'bearer', expires_in: 3600 * 24 * 365, expires_at: Math.floor(Date.now() / 1000) + 3600 * 24 * 365,
        user: { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'google' }, user_metadata: {}, created_at: new Date().toISOString() } };
      await c.addInitScript(s => { if (!sessionStorage.getItem('emg-out')) localStorage.setItem('emerger-auth', s); }, JSON.stringify(session));
    }
    return c;
  };
  const watch = (p, errs) => { p.on('pageerror', e => errs.push('pageerror: ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/favicon|401|realtime|websocket|127\.0\.0\.1:59999|ERR_CONNECTION_REFUSED|Failed to fetch/i.test(m.text())) errs.push('console: ' + m.text()); }); p.on('dialog', d => { errs.push('dialog (XSS?): ' + d.message()); d.dismiss(); }); };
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
    try { await p.goto(BASE + '/'); await p.waitForSelector('#app > *:not(.skw)'); await f(p, errs); } catch (e) { errs.push(e.message.split('\n')[0]); errs.push('toast: ' + await p.textContent('#banner-zone').catch(() => '')); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'fail_' + name.replace(/\W+/g, '_') + '.png'), fullPage: true }).catch(() => {}); }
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
    const l = (await A.query('select * from loans where member_id=$1', [users.m1.id])).rows[0];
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
    await p.waitForSelector('text=Rules saved', { timeout: 5000 }); expect(Number(await one("select value from settings where key='fee_rate_bps'")) === 600, 'not saved');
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
    await p.evaluate(() => sessionStorage.setItem('emg-out', '1'));
    await p.click('#nav button:has-text("Profile")'); await p.click('button:has-text("Sign out")'); await p.waitForSelector('text=Continue with Google');
    expect(!(await p.evaluate(() => localStorage.getItem('emerger-auth'))), 'session kept after sign out');
    await p.reload(); await p.waitForSelector('text=Continue with Google');
  });

  await b.close(); srv.close(); await A.end(); await db.end();
  console.log(`\nUI cases: ${n}, with errors: ${bad}`);
  if (axe) console.log('axe serious/critical: ' + (axeFail.size ? '\n  ' + [...axeFail].join('\n  ') : 'none'));
  process.exit(bad || axeFail.size ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
