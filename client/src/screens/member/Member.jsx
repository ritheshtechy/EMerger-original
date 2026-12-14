// Member screens: Home (state-driven hero), Loan (timeline, repay), History, Profile, and the agreement reader.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../store';
import { Ic } from '../../components/icons';
import { Av, Ibb, Kv, Mono, Sec, Chip, Big, Empty, Tag, CopyBtn, Qr, Timeline, Spark, AmountField, UtrField, utrOk } from '../../components/ui';
import Security from '../../components/Security';
import { fm, sayM, fd, fdy, fdt, rel, dd, upiTail, tail4, upi, NM, LIVE, OPEN, PAST, R, toPaise } from '../../lib/format';
import { agrText, agrBlocks, sha256hex } from '../../lib/agreement';
import { makePdf } from '../../lib/pdf';
import { api } from '../../lib/api';

const usePdf = () => {
  const { D, say } = useApp();
  return async (kind, id) => { try { say('Preparing PDF…', 'i'); await makePdf(kind, id, D); say(''); } catch (e) { say('Could not create PDF: ' + e.message); } };
};
const PdfBtn = ({ kind, id, children, className = 'ghost cp' }) => { const pdf = usePdf(); return <button className={className} onClick={() => pdf(kind, id)}><Ic n="download" s={16} />{children}</button>; };
const myLive = (D, me) => D.loans.find(x => x.member_id === me.id && LIVE.includes(x.status));
const autoMax = (me, D) => Math.floor(me.current_limit * D.set.auto_approve_pct / 100);

export default function Member() {
  const { tab } = useApp();
  return <>{tab === 'history' ? <History /> : tab === 'profile' ? <Profile /> : tab === 'loan' ? <Loan /> : <Home />}<Reader /></>;
}

// ---------------- Home
function RequestForm() {
  const { me, D, H, ask, act, say } = useApp();
  const [v, setV] = useState('');
  const a = toPaise(v), f = H.fee(a), ap = autoMax(me, D), mn = D.set.min_loan;
  const ch = [[mn, fm(mn)]]; if (ap > mn && ap < me.current_limit) ch.push([ap, fm(ap)]); if (me.current_limit > mn) ch.push([me.current_limit, 'Max ' + fm(me.current_limit)]);
  let e = ''; if (a && a < mn) e = 'Minimum is ' + fm(mn); else if (a > me.current_limit) e = 'Your limit is ' + fm(me.current_limit);
  const review = () => ask(() => {
    if (me.status !== 'active') return 'Your account is ' + me.status + '. Contact the owner.';
    if (!a) return 'Enter an amount first.'; if (a < mn) return 'Minimum is ' + fm(mn) + '.'; if (a > me.current_limit) return 'Your limit is ' + fm(me.current_limit) + '.';
    return { t: 'Request ' + fm(a) + '?', ok: 'Request loan',
      b: <><div className="box"><Kv a="You request" b={fm(a)} /><Kv a={'Processing fee (' + D.set.fee_rate_bps / 100 + '%)'} b={'− ' + fm(f)} />
        <Kv a="You receive" b={<span className="pos">{fm(a - f)}</span>} c="tot" /><Kv a="You repay" b={fm(a) + ' within ' + D.set.term_days + ' days'} /></div>
        <p className="mu">{a <= ap ? 'This is approved instantly. Next you will read and sign the agreement.' : 'The owner will review this request. You will get a notification.'}</p></>,
      run: async () => {
        const lid = await act('request_loan', { amt: a });
        if (!lid) return;
        const st = ((await api.state().catch(() => null))?.loans || []).find(x => x.id === lid)?.status;
        say(st === 'awaiting_signature' ? 'Approved instantly. Read and sign the agreement next.' : st === 'queued' ? 'The pool is short right now, so your request is in the queue.' : 'Request sent to the owner for approval.', 's');
      } };
  });
  return <div className="card"><h2>Request a loan</h2><label className="f mt0 cn" htmlFor="amt">How much?</label>
    <AmountField id="amt" value={v} onChange={setV} describedBy="pvh" invalid={!!e} />
    <p className={'help cn' + (e ? ' bad' : '')} id="pvh">{e || 'Limit ' + fm(me.current_limit) + ' · Min ' + fm(mn)}</p>
    <div className="chips">{ch.map(([x, t]) => <button key={t} type="button" onClick={() => setV(String(x / 100))}>{t}</button>)}</div>
    <div className="box" aria-live="polite"><Kv a="You request" b={fm(a)} /><Kv a={'Processing fee (' + D.set.fee_rate_bps / 100 + '%)'} b={'− ' + fm(f)} />
      <Kv a="You receive" b={<span className="pos">{fm(Math.max(0, a - f))}</span>} c="tot" />
      <div className="kv hi"><span>You repay</span><b>{fm(a)} in {D.set.term_days} days</b></div><div style={{ height: 8 }} /></div>
    <button className="blk" onClick={review}>Continue</button>
    <p className="help cn">{!a ? 'Approved instantly up to ' + fm(ap) : a <= ap ? 'Approved instantly' : 'Needs owner approval'}</p></div>;
}

function Home() {
  const { me, D, H, go } = useApp();
  const l = myLive(D, me);
  if (me.status !== 'active' && !(l && OPEN.includes(l.status)))
    return <><section className="hero bad"><div className="lb"><span>Account paused</span><span className="gl">{me.status}</span></div><div className="big">Paused</div>
      <p className="sub">You cannot request new loans right now. Please contact the owner.</p></section>
      {D.owner.name && <div className="card"><Kv a="Owner" b={D.owner.name} /></div>}</>;
  if (!l) {
    const lc = D.loans.filter(x => x.member_id === me.id && x.status === 'closed').sort((a, b) => Date.parse(b.closed_at) - Date.parse(a.closed_at))[0];
    const lh = D.lh.find(x => x.member_id === me.id && x.reason === 'growth');
    return <><section className="hero"><div className="lb"><span>You can borrow up to</span><span className="gl">Limit</span></div><Big a={me.current_limit} />
      <p className="sub">Close each loan on time to raise your limit by {fm(D.set.limit_step)}.</p></section>
      {lc && lc.closed_on_time && lh && Date.now() - Date.parse(lh.created_at) < 7 * 864e5 &&
        <div className="card goldcard"><div className="tx"><Ibb n="trend" c="gold" /><div className="bd"><b>On time again. Your limit is now {fm(lh.new_limit)}.</b><span className="mu sm">Up from {fm(lh.old_limit)}</span></div></div></div>}
      <RequestForm /></>;
  }
  const net = l.principal - l.disbursal_fee;
  if (['pending_owner_approval', 'queued'].includes(l.status)) {
    const pos = l.status === 'queued' ? D.loans.filter(x => x.status === 'queued' && x.queue_position < l.queue_position).length + 1 : 0;
    return <><section className="hero"><div className="lb"><span>Request sent</span><span className="gl">{NM[l.status]}</span></div><Big a={l.principal} />
      <p className="sub">{l.status === 'queued' ? "The pool is short. You're #" + pos + ' in line. Expires ' + fd(l.queue_expires_at) + '.' : 'The owner is reviewing your request.'}</p></section><LiveCard l={l} /></>;
  }
  if (l.status === 'awaiting_signature')
    return <><section className="hero"><div className="lb"><span>Approved</span><span className="gl">{NM[l.status]}</span></div><div className="big">Ready to sign</div>
      <p className="sub">Loan {fm(l.principal)} · you receive {fm(net)}</p></section><LiveCard l={l} /></>;
  if (l.status === 'awaiting_payout')
    return <><section className="hero"><div className="lb"><span>Owner is sending</span><span className="gl">{NM[l.status]}</span></div><Big a={net} label={'Owner is sending ' + sayM(net)} />
      <p className="sub">To your UPI {upiTail(me.upi_id)}. You will get a notification.</p></section><LiveCard l={l} /></>;
  const oP = H.outP(l), lf = H.lfDue(l), due = oP + lf, days = dd(l.due_date), paid = l.principal - oP, pc = R(paid * 100 / l.principal);
  const pend = D.reps.find(r => r.loan_id === l.id && r.status === 'pending'), g = D.set.grace_days;
  const late = l.status !== 'active', daily = R(oP * D.set.late_fee_rate_bps_per_day / 10000), feeIn = g + days + 1;
  return <>
    <section className={'hero' + (late ? ' bad' : '')}><div className="lb"><span>{l.status === 'defaulted' ? 'Account paused' : late ? 'Overdue' : 'You owe'}</span><span className="gl">{NM[l.status]}</span></div><Big a={due} />
      <p className="sub">{l.status === 'defaulted' ? 'Settle ' + fm(due) + ' to continue.' : late ? (lf || feeIn <= 0 ? 'Late fee ' + fm(daily) + ' per day' : 'Late fees start ' + rel(feeIn) + ' (' + fm(daily) + ' per day)') : 'Due ' + fd(l.due_date) + ' · ' + rel(days)}</p>
      <div className="meter" role="progressbar" aria-label="Repaid" aria-valuenow={pc} aria-valuemin="0" aria-valuemax="100"><i style={{ width: pc + '%' }} /></div>
      <div className="ft"><span>Repaid {fm(paid)}</span><span>Limit {fm(me.current_limit)}</span></div></section>
    {pend ? <PendingCard r={pend} />
      : <div className="card">{late ? <Chip c="bad" i="alert">Overdue</Chip> : days <= 3 ? <Chip c="wa" i="clock">Due soon</Chip> : <Chip c="ok" i="check">On track</Chip>}
        <p className="mt"><b>Repay {fm(due)}{late ? ' now' : ' by ' + fd(l.due_date)}</b></p>
        <p className="mu sm">No repayment fee. {late ? 'Paying now stops more late fees.' : 'Late fees start after ' + g + ' grace days.'}</p>
        <button className={'blk mt' + (late ? ' bad' : '')} onClick={() => go('loan')}>Repay now</button></div>}
    {!late && <div className="card"><div className="kv"><span>Next limit if on time</span><b className="goldt">{fm(me.current_limit + D.set.limit_step)} ↑</b></div></div>}
  </>;
}
const PendingCard = ({ r, more }) => <div className="card"><Chip c="wa" i="clock">Pending</Chip><p className="mt"><b>Waiting for the owner to confirm {fm(r.total_paid)}</b></p>
  <p className="mu sm">UTR …{tail4(r.utr)} · submitted {fdt(r.created_at)}{more ? '. The owner checks their bank before confirming.' : ''}</p></div>;

function LiveCard({ l }) {
  const { D, H, ask, act, setReader } = useApp();
  const cancel = () => ask({ t: 'Cancel this request?', b: <p>Your request for <b>{fm(l.principal)}</b> will be cancelled. You can request again later.</p>, ok: 'Cancel request', no: 'Keep it', bad: 1,
    run: () => act('cancel_loan', { lid: l.id }, 'Request cancelled.') });
  return <><div className="card"><Timeline l={l} D={D} outP={H.outP} />
    <div className="box"><Kv a="Loan" b={fm(l.principal)} /><Kv a="Processing fee" b={'− ' + fm(l.disbursal_fee)} /><Kv a="You receive" b={fm(l.principal - l.disbursal_fee)} c="tot" /></div>
    {l.status === 'awaiting_signature' && <><div className="info">Approved. Read the agreement to the end, then e-sign it. Signing is unlocked when you reach the end.</div>
      <button className="blk mt" onClick={() => setReader(l.id)}><Ic n="pen" s={18} />Read and sign agreement</button>
      <button className="txt blk" onClick={cancel}>Cancel request</button></>}
    {['pending_owner_approval', 'queued'].includes(l.status) && <><p className="mu sm">{l.status === 'queued' ? 'You will be asked to sign as soon as cash is free.' : 'You will get a notification when the owner decides.'}</p>
      <button className="sec2 blk mt" onClick={cancel}>Cancel request</button></>}
    {l.status === 'awaiting_payout' && <p className="mu sm">Signed {fdt(l.signed_at)}. Payouts usually arrive the same day.</p>}
  </div>{l.signed_at && <SignedCard l={l} />}</>;
}

function SignedCard({ l }) {
  const { me } = useApp();
  if (!l.signed_at) return null;
  const h = l.agreement_hash || '';
  return <><Sec t="Agreement" /><div className="card"><div className="tx"><Ibb n="pen" c="in" /><div className="bd"><b>Signed by {l.signed_name || me.full_name}</b>
    <span className="mu sm">{fdt(l.signed_at)}{h && <> · fingerprint <Mono>{h.slice(0, 8)}</Mono></>}</span></div></div>
    <div className="row">{h && <CopyBtn v={h} l="Copy fingerprint" />}<PdfBtn kind="agreement" id={l.id}>Agreement PDF</PdfBtn></div></div></>;
}

// ---------------- Loan
function Loan() {
  const { me, D, H, go } = useApp();
  const l = myLive(D, me);
  if (!l) return <div className="card mt"><Empty t="No live loan right now." k="wallet"><button className="sec2 mt" onClick={() => go('home')}>Request a loan</button></Empty></div>;
  if (!OPEN.includes(l.status)) return <><div className="mt" /><LiveCard l={l} /></>;
  const oP = H.outP(l), lf = H.lfDue(l), paid = l.principal - oP, pend = D.reps.find(r => r.loan_id === l.id && r.status === 'pending');
  const last = D.reps.filter(r => r.loan_id === l.id).sort((a, b) => b.id - a.id)[0], rs = D.reps.filter(r => r.loan_id === l.id && r.status === 'confirmed');
  return <>
    <div className="card mt"><div className="row sb nw mt0"><div className="f1"><span className="mu sm">Remaining to pay</span><Big a={oP + lf} /></div><Tag l={l} /></div>
      <Timeline l={l} D={D} outP={H.outP} />
      <div className="box"><Kv a="Principal" b={fm(l.principal)} /><Kv a="Processing fee (at payout)" b={fm(l.disbursal_fee)} /><Kv a="You received" b={fm(l.principal - l.disbursal_fee)} />
        <Kv a="Repaid" b={fm(paid)} /><Kv a="Late fees" b={fm(lf)} /><Kv a="Remaining" b={fm(oP + lf)} c="tot" /></div>
      <Kv a="Due date" b={fdy(l.due_date) + ' · ' + rel(dd(l.due_date))} /></div>
    {pend ? <PendingCard r={pend} more /> : <>
      {last && last.status === 'rejected' && <><div className="note bad">We couldn't match your last UTR (…{tail4(last.utr)}). Please check it and send it again.</div><div className="mt" /></>}
      <div className="card"><RepayBox l={l} oP={oP} lf={lf} /></div></>}
    <SignedCard l={l} />
    {rs.length > 0 && <><Sec t="Receipts" /><div className="card">{rs.map(r => <div className="tx" key={r.id}><Ibb n="check" c="ok" /><div className="bd"><b>{fm(r.total_paid)}</b>
      <span className="mu sm">{fdt(r.confirmed_at)} · UTR …{tail4(r.utr)}</span></div><PdfBtn kind="receipt" id={r.id}>PDF</PdfBtn></div>)}</div></>}
  </>;
}

// Guided UPI repayment: amount → open UPI app → enter UTR → submit
function RepayBox({ l, oP, lf }) {
  const { D, act, say } = useApp();
  const o = D.owner || {};
  const [v, setV] = useState(String(oP / 100)), [step, setStep] = useState(null), [utr, setUtr] = useState('');
  const helpRef = useRef(null);
  const a = oP ? toPaise(v) : 0, bad = (a <= 0 && oP > 0) || a > oP;
  const pay = <><b>{o.name || 'the owner'}</b> ({upiTail(o.upi_id)})</>;
  const start = () => {
    if (!o.upi_id) { say('Owner UPI ID not found.'); return; }
    if (a < 0 || a > oP || (a === 0 && (oP > 0 || lf <= 0))) { say('Enter a principal between ₹0.01 and ' + fm(oP)); return; }
    const total = a + lf, url = upi(o.upi_id, o.name || 'Owner', total, 'Emerger repay loan #' + l.id);
    setStep({ amt: a, total, url }); say('Finish the payment in your UPI app, then come back and enter the UTR.', 'i');
    setTimeout(() => { if (helpRef.current && !document.hidden) helpRef.current.open = true; }, 2000);
    location.href = url;
  };
  const submit = async () => {
    if (await act('submit_repayment', { lid: l.id, pa: step.amt, utr: utr.replace(/\s+/g, '') }, 'Repayment submitted. The owner will check their bank before confirming.')) setStep(null);
  };
  if (!step) return <><h2>Repay</h2>
    {oP ? <><label className="f" htmlFor="ra">Principal to repay (₹)</label><input id="ra" type="number" inputMode="decimal" value={v} onChange={e => setV(e.target.value)} aria-describedby="pr-h" aria-invalid={bad ? 'true' : 'false'} />
      <p className={'help' + (bad ? ' bad' : '')} id="pr-h">{bad ? 'Enter between ₹0.01 and ' + fm(oP) : 'You can repay part now and the rest later.'}</p></>
      : <div className="note">Principal is fully repaid. Pay the remaining late fee to close the loan.</div>}
    <div className="box"><Kv a="Principal" b={fm(a)} /><Kv a="Late fees" b={fm(lf)} /><Kv a="Repayment fee" b={<span className="pos">None</span>} /><Kv a="Total to pay" b={fm(a + lf)} c="tot" /></div>
    <p className="mu sm">Pay to {pay}</p><button className="blk mt" onClick={start}><Ic n="send" s={18} />Pay in UPI app</button></>;
  const links = u => <p className="mu sm cn">Or open directly: <a className="l" href={u.replace('upi://pay', 'tez://upi/pay')}>Google Pay</a> · <a className="l" href={u.replace('upi://pay', 'phonepe://pay')}>PhonePe</a> · <a className="l" href={u.replace('upi://pay', 'paytmmp://pay')}>Paytm</a></p>;
  return <><h2>Pay {fm(step.total)}</h2><p className="mu sm">to {pay}</p>
    <div className="box"><Kv a="UPI ID" b={<Mono>{o.upi_id}</Mono>} /><Kv a="Amount" b={fm(step.total)} c="tot" /></div>
    <a className="btn blk" href={step.url}><Ic n="send" s={18} />Pay in UPI app</a>
    <div className="row"><CopyBtn v={o.upi_id} l="Copy UPI ID" /><CopyBtn v={(step.total / 100).toFixed(2)} l="Copy amount" /></div>
    <details className="mt" id="upihelp" ref={helpRef}><summary><Ic n="qr" s={18} />UPI app didn't open? Copy the details or share the QR</summary><Qr t={step.url} />{links(step.url)}<p className="mu sm">On a computer, scan the QR with your phone.</p></details>
    <UtrField id="utr" label="After paying, enter the UTR" value={utr} onChange={setUtr} paste onPasteFail={() => say('Paste is blocked. Long-press the field and paste.', 'i')} />
    <p className="help">Find it in your UPI app under the payment details. The owner checks their bank before confirming.</p>
    <button className="blk mt" disabled={!utrOk(utr)} onClick={submit}>I have paid, submit</button>
    <button className="txt blk" onClick={() => { setStep(null); say(''); }}>Back</button></>;
}

// ---------------- Agreement reader (full screen). Signing unlocks after scrolling to the end.
function Reader() {
  const { reader, setReader, D, H, act, say } = useApp();
  const [pc, setPc] = useState(0), [read, setRead] = useState(false);
  const box = useRef(null);
  useEffect(() => { setPc(0); setRead(false); }, [reader]);
  const check = () => {
    const e = box.current; if (!e) return;
    const max = e.scrollHeight - e.clientHeight, p = max <= 4 ? 100 : Math.min(100, Math.round(e.scrollTop * 100 / max));
    setPc(p); if (p >= 99) setRead(true);
  };
  useEffect(() => { if (reader === null) return; const t = setTimeout(check, 60); return () => clearTimeout(t); }, [reader, D]); // short screens: already at the end
  useEffect(() => {
    if (reader === null) return;
    const k = e => { if (e.key === 'Escape') setReader(null); };
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k);
  }, [reader, setReader]);
  const l = reader !== null && D.loans.find(x => x.id === reader);
  if (!l) return null;
  const m = H.U(l.member_id), S = D.set, txt = agrText(l, m, S, D.owner), shown = read ? 100 : pc;
  const sign = async () => {
    if (!read) { say('Read the whole agreement to the end first.'); return; }
    const h = await sha256hex(txt);
    if (await act('sign_loan', { lid: l.id, txt, h }, 'Signed. The owner will send ' + fm(l.principal - l.disbursal_fee) + '.')) setReader(null);
  };
  return <div className="reader" id="modal-agreement" role="dialog" aria-modal="true" aria-labelledby="agr-t">
    <div className="rh"><div className="r"><button className="txt" onClick={() => setReader(null)} aria-label="Close agreement"><Ic n="x" s={22} /></button><b id="agr-t">Loan agreement</b><span className="mu sm">{shown}% read</span></div>
      <div className="pbar" role="progressbar" aria-label="Reading progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={shown}><i style={{ width: shown + '%' }} /></div></div>
    <div id="agr" tabIndex={0} ref={box} onScroll={check}><div className="in">
      <div className="keyt" aria-label="Key terms"><Kv a="Principal" b={fm(l.principal)} /><Kv a="You receive" b={fm(l.principal - l.disbursal_fee)} /><Kv a="You repay" b={fm(l.principal)} />
        <Kv a="Due" b={'within ' + S.term_days + ' days of payout'} /><Kv a="Late fee" b={S.late_fee_rate_bps_per_day / 100 + '% a day after ' + S.grace_days + ' grace days'} /></div>
      {agrBlocks(txt).map(b => <div key={b.h}><h3>{b.h}</h3>{b.lines.map((x, i) => <p key={i}>{x}</p>)}</div>)}
      <p className="mu cn" style={{ marginTop: 24 }}>End of agreement</p></div></div>
    <div className="rf"><div className="in"><p className="mu sm cn">{read ? 'You have read the whole agreement. You can now e-sign.' : 'Scroll to the end to unlock signing'}</p>
      <p className="sm cn mu">Signing as <b>{m.full_name}</b> · saved with a unique fingerprint (SHA-256)</p>
      <button className="blk mt" id="signb" disabled={!read} onClick={sign}><Ic n="pen" s={18} />I agree, e-sign</button></div></div></div>;
}

// ---------------- History
function History() {
  const { me, D, ui, setUi } = useApp();
  const hf = ui.hf;
  let past = D.loans.filter(l => l.member_id === me.id && PAST.includes(l.status));
  if (hf === 'closed') past = past.filter(l => l.status === 'closed'); if (hf === 'late') past = past.filter(l => l.status === 'closed' && !l.closed_on_time);
  const by = {}; past.forEach(l => { const k = new Date(l.created_at).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }); (by[k] = by[k] || []).push(l); });
  const lh = D.lh.filter(x => x.member_id === me.id).slice().reverse();
  return <>
    <div className="seg mt" role="group" aria-label="Filter">{[['all', 'All'], ['closed', 'Closed'], ['late', 'Late']].map(([k, t]) =>
      <button key={k} className={hf === k ? 'on' : ''} aria-pressed={hf === k} onClick={() => setUi(u => ({ ...u, hf: k }))}>{t}</button>)}</div>
    {Object.keys(by).length ? Object.keys(by).map(k => <div key={k}><p className="grp">{k}</p><div className="card">{by[k].map(l => {
      const rs = D.reps.filter(r => r.loan_id === l.id && r.status === 'confirmed');
      return <details className="hist" key={l.id}><summary><div className="bd"><b>{fm(l.principal)}</b><span className="mu sm">Loan #{l.id} · {fd(l.created_at)}</span></div><Tag l={l} /></summary>
        <div className="box"><Kv a="Processing fee" b={fm(l.disbursal_fee)} /><Kv a="Late fees paid" b={fm(l.late_fee_paid)} />{l.closed_at && <Kv a="Closed" b={fdy(l.closed_at)} />}</div>
        <div className="row mt0">{l.signed_at && <PdfBtn kind="agreement" id={l.id}>Agreement</PdfBtn>}{rs.map(r => <PdfBtn key={r.id} kind="receipt" id={r.id}>Receipt {fm(r.total_paid)}</PdfBtn>)}</div></details>;
    })}</div></div>) : <div className="card"><Empty t={hf === 'all' ? 'No loans yet. Your first one will show here.' : 'Nothing here.'} /></div>}
    <Sec t="Limit history" /><div className="card">{lh.length ? <><Spark v={[lh[0].old_limit].concat(lh.map(x => x.new_limit))} />
      <div className="row sb sm mu mt0"><span>{fm(lh[0].old_limit)}</span><span>Now {fm(me.current_limit)}</span></div></> : <Empty t="Your limit grows when you close a loan on time." k="list" />}</div>
    <div className="card"><div className="tx"><Ibb n="file" c="in" /><div className="bd"><b>Account statement</b><span className="mu sm">All your loans and repayments in one PDF</span></div><PdfBtn kind="statement" id={me.id}>PDF</PdfBtn></div></div>
  </>;
}

// ---------------- Profile
function Profile() {
  const { me, setSheet } = useApp();
  const pdf = usePdf();
  return <>
    <div className="card cn mt"><Av n={me.full_name} c="lg" /><h2 style={{ marginTop: 10, fontSize: '1.25rem' }}>{me.full_name}</h2><span className="mu sm">{me.email || ''}</span></div>
    <div className="card"><h3>Details</h3><Kv a="Mobile" b={<Mono>{me.mobile || ''}</Mono>} /><Kv a="UPI ID" b={<Mono>{me.upi_id}</Mono>} /><Kv a="Credit limit" b={fm(me.current_limit)} /><Kv a="Account" b={me.status} />
      <p className="help">To change your UPI ID, ask the owner.</p></div>
    <div className="card"><h3>Documents</h3><button className="lrow" onClick={() => pdf('statement', me.id)}><Ibb n="download" c="in" /><span>Download statement</span></button>
      <button className="lrow" onClick={() => setSheet('fees')}><Ibb n="file" c="gr" /><span>How fees work</span></button></div>
    <Security /></>;
}
