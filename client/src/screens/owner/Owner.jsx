// Owner screens: Inbox (decisions with guard rails), Members, Pool, Reports, More (rules, housekeeping, audit, security).
import { useState } from 'react';
import { useApp } from '../../store';
import { Ic } from '../../components/icons';
import { Av, Ibb, Kv, Mono, Sec, Chip, Big, Empty, Tag, CopyBtn, Qr, AmountField, UtrField, utrOk } from '../../components/ui';
import Security from '../../components/Security';
import { fm, sayM, fd, fdy, fdt, ago, dd, first, upiTail, maskMob, upi, NM, LIVE, OPEN, R, toPaise, SETS, setFmt, LT, ist } from '../../lib/format';
import { makePdf, toCsv, download } from '../../lib/pdf';
import { api } from '../../lib/api';

export default function Owner() {
  const { tab } = useApp();
  return ({ inbox: <Inbox />, pool: <Pool />, members: <Members />, reports: <Reports />, settings: <Settings /> })[tab || 'inbox'] || <Inbox />;
}
const usePdf = () => {
  const { D, say } = useApp();
  return async (kind, id, extra) => { try { say('Preparing PDF…', 'i'); await makePdf(kind, id, D, extra); say(''); } catch (e) { say('Could not create PDF: ' + e.message); } };
};
const overdueAmt = (D, H) => D.loans.filter(l => ['overdue', 'defaulted'].includes(l.status)).reduce((s, l) => s + H.outP(l), 0);
const Dhd = ({ tag, cls, m, sub }) => <div className="hd"><Av n={m.full_name} /><div className="bd"><b>{m.full_name}</b><span className="mu sm">{sub}</span></div><Chip c={cls}>{tag}</Chip></div>;

// Shared confirm builders
function useLoanActions() {
  const { D, H, ask, act } = useApp();
  const reject = l => {
    const m = H.U(l.member_id), pre = ['pending_owner_approval', 'queued'].includes(l.status);
    ask({ t: (pre ? 'Decline ' : 'Cancel ') + first(m.full_name) + "'s " + fm(l.principal) + (pre ? ' request?' : ' loan?'),
      b: <p>{pre ? 'They will be told the request was declined.' : 'No money has been sent yet. The loan will be cancelled and the reserved cash freed.'}</p>,
      ok: pre ? 'Decline' : 'Cancel loan', no: 'Go back', bad: 1, run: () => act('reject_loan', { lid: l.id }, 'Done. The member has been told.') });
  };
  const approve = l => {
    const m = H.U(l.member_id), fr = (D.fs || {}).free || 0;
    ask({ t: 'Approve ' + fm(l.principal) + ' for ' + m.full_name + '?', ok: 'Approve',
      b: <><div className="box"><Kv a="Loan" b={fm(l.principal)} /><Kv a="They receive" b={fm(l.principal - l.disbursal_fee)} />
        <Kv a="Free pool after" b={fr >= l.principal ? fm(fr - l.principal) : <span className="neg">Short by {fm(l.principal - fr)}</span>} /></div>
        <p className="mu">{fr >= l.principal ? 'They will be asked to read and sign the agreement. You pay out after they sign.' : 'The pool is short, so the request will wait in the queue until cash is free.'}</p></>,
      run: () => act('approve_loan', { lid: l.id }, 'Approved. The member will be asked to sign.') });
  };
  return { reject, approve };
}

// ---------------- Inbox
function ApproveCard({ l }) {
  const { D, H } = useApp(); const { reject, approve } = useLoanActions();
  const m = H.U(l.member_id), fr = (D.fs || {}).free || 0;
  return <div className="dc"><Dhd tag="Approve" cls="in" m={m} sub={ago(l.created_at)} /><div className="amtl">{fm(l.principal)}</div>
    <div className="math">They receive {fm(l.principal - l.disbursal_fee)} after the {fm(l.disbursal_fee)} fee</div>
    <div className="box"><Kv a="Limit" b={fm(m.current_limit)} /><Kv a="Record" b={H.onTime(l.member_id)} /><Kv a="Account" b={m.status} />
      <Kv a={fr >= l.principal ? 'Free pool after' : 'Pool short by'} b={fr >= l.principal ? fm(fr - l.principal) : <span className="neg">{fm(l.principal - fr)}</span>} /></div>
    {m.status !== 'active' && <div className="note bad">This member is {m.status}. Decline the request.</div>}
    <div className="two"><button className="sec2" onClick={() => reject(l)}>Decline</button><button disabled={m.status !== 'active'} onClick={() => approve(l)}>Approve</button></div></div>;
}

function PayRow({ l }) {
  const { H, ask, act } = useApp(); const { reject } = useLoanActions(); const pdf = usePdf();
  const [utr, setUtr] = useState(''), [sent, setSent] = useState(false);
  const m = H.U(l.member_id), a = l.principal - l.disbursal_fee, u = upi(m.upi_id, m.full_name, a, 'Emerger loan #' + l.id), clean = utr.replace(/\s+/g, '');
  const mark = () => ask(() => {
    if (!/^\d{12}$/.test(clean)) return 'Enter the 12-digit UTR from your UPI app first.';
    return { t: 'Mark ' + fm(a) + ' as paid?', ok: 'Mark as paid',
      b: <><div className="box"><Kv a="Sent" b={fm(a)} /><Kv a="To" b={m.full_name} /><Kv a="UPI ID" b={<Mono>{m.upi_id}</Mono>} /><Kv a="UTR" b={<Mono>{clean}</Mono>} /></div>
        <div className="note">Only confirm after {fm(a)} has left your account. The due date starts now.</div></>,
      run: () => act('mark_paid', { lid: l.id, utr: clean }, 'Marked as paid. The due date starts today.') };
  });
  return <div className="dc"><Dhd tag="Pay out" cls="wa" m={m} sub={'Signed ' + ago(l.signed_at)} />
    <div className="amtl" aria-label={'Send ' + sayM(a)}>Send {fm(a)}</div><div className="math">{fm(l.principal)} loan − {fm(l.disbursal_fee)} fee</div>
    <div className="box"><Kv a="Pay" b={<><b>{m.full_name}</b> ({upiTail(m.upi_id)})</>} /><Kv a="UPI ID" b={<Mono>{m.upi_id}</Mono>} /></div>
    {m.status !== 'active' ? <div className="note bad">This member is {m.status}. Do not pay out. Cancel the loan instead.</div> : <>
      <a className="btn blk" href={u}><Ic n="send" s={18} />Pay in UPI app</a>
      <div className="row"><CopyBtn v={m.upi_id} l="Copy UPI ID" /><CopyBtn v={(a / 100).toFixed(2)} l="Copy amount" /></div>
      <details className="mt"><summary><Ic n="qr" s={18} />UPI app didn't open? Show QR</summary><Qr t={u} /></details>
      <UtrField id={'u' + l.id} label="UTR from your UPI app" value={utr} onChange={setUtr} />
      <label className="ckr"><input type="checkbox" id={'k' + l.id} checked={sent} onChange={e => setSent(e.target.checked)} /><span>I have sent <b>{fm(a)}</b> to <b>{m.full_name}</b> and the money has left my account.</span></label>
      <button className="blk" disabled={!(utrOk(utr) && sent)} onClick={mark}>Mark as paid</button></>}
    <div className="row"><a className="l sm" href="#" onClick={e => { e.preventDefault(); pdf('agreement', l.id); }}>Signed agreement (PDF)</a><span className="sp" />
      <button className="txt sm" onClick={() => reject(l)}>Cancel loan</button></div></div>;
}

function ConfirmCard({ r }) {
  const { D, H, ask, act } = useApp();
  const [k, setK] = useState({ a: false, s: false, u: false });
  const m = H.U(r.member_id), i = r.id;
  const confirm = () => {
    const l = D.loans.find(x => x.id === r.loan_id), left = H.outP(l) - r.principal_paid, lfl = H.lfDue(l) - r.late_fee_paid;
    ask({ t: 'Confirm ' + fm(r.total_paid) + ' from ' + m.full_name + '?', ok: 'Confirm repayment',
      b: <><div className="box"><Kv a="Principal" b={fm(r.principal_paid)} />{r.late_fee_paid > 0 && <Kv a="Late fees" b={fm(r.late_fee_paid)} />}<Kv a="UTR" b={<Mono>{r.utr}</Mono>} />
        <Kv a="Remaining after" b={left <= 0 && lfl <= 0 ? <span className="pos">Loan closes</span> : fm(Math.max(0, left) + Math.max(0, lfl))} c="tot" /></div>
        <p className="mu">This adds a line to the ledger and cannot be undone.</p></>,
      run: () => act('confirm_repayment', { rid: i }, 'Repayment confirmed and recorded in the ledger.') });
  };
  const rejectR = () => ask({ t: 'Reject this UTR?', b: <><p>{first(m.full_name)} will see:</p><div className="info">“We couldn't match this UTR. Please check it and send it again.”</div></>,
    ok: 'Reject UTR', no: 'Go back', bad: 1, run: () => act('reject_repayment', { rid: i }, 'Repayment rejected. The member will be asked to check the UTR.') });
  const ck = (key, id, text) => <label className="ckr"><input type="checkbox" id={id + i} checked={k[key]} onChange={e => setK(x => ({ ...x, [key]: e.target.checked }))} /><span>{text}</span></label>;
  return <div className="dc"><Dhd tag="Confirm" cls="ok" m={m} sub={ago(r.created_at)} /><div className="amtl">{first(m.full_name)} paid {fm(r.total_paid)}</div>
    <p className="mu sm mt">What the member says</p>
    <div className="box mt0"><Kv a="Amount" b={fm(r.total_paid)} /><Kv a="Principal" b={fm(r.principal_paid)} />{r.late_fee_paid > 0 && <Kv a="Late fees" b={fm(r.late_fee_paid)} />}
      <Kv a="UTR" b={<Mono>{r.utr}</Mono>} /><Kv a="Sent" b={fdt(r.created_at)} /></div>
    <div className="row mt0"><CopyBtn v={r.utr} l="Copy UTR" /></div>
    <p className="mu sm mt">Check in your bank or UPI app</p>
    {ck('a', 'ca', 'Amount ' + fm(r.total_paid) + ' received')}{ck('s', 'cs', 'Sender is ' + m.full_name)}{ck('u', 'cu', 'UTR matches')}
    <div className="two"><button className="sec2" onClick={rejectR}>Reject UTR</button><button disabled={!(k.a && k.s && k.u)} onClick={confirm}>Confirm</button></div></div>;
}

function Inbox() {
  const { D, H, go, act } = useApp(); const { reject } = useLoanActions();
  const old = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at), ls = s => D.loans.filter(l => l.status === s).sort(old), fs = D.fs || {};
  const cs = ls('awaiting_payout'), ap = ls('pending_owner_approval'), rp = D.reps.filter(r => r.status === 'pending').sort(old), sg = ls('awaiting_signature'), n = cs.length + ap.length + rp.length, od = overdueAmt(D, H);
  const q = ls('queued').sort((a, b) => a.queue_position - b.queue_position), need = q.reduce((s, l) => s + l.principal, 0);
  return <>
    <div className="tiles mt"><div className="tile"><span>Free pool</span><b>{fm(fs.free || 0)}</b></div><div className="tile"><span>Lent out</span><b>{fm(fs.outstanding || 0)}</b></div>
      <button className={'tile tbtn' + (od ? ' bad' : '')} onClick={() => go('members', { mf: 'overdue' })}><span>Overdue</span><b>{fm(od)}</b></button></div>
    {!n && <div className="card"><Empty t="All caught up. Nothing is waiting for you." k="inbox"><button className="sec2 mt" onClick={() => go('members')}>Invite a member</button></Empty></div>}
    {ap.length > 0 && <><Sec t="Needs approval" r={<Chip c="in">{ap.length}</Chip>} />{ap.map(l => <ApproveCard key={l.id} l={l} />)}</>}
    {cs.length > 0 && <><Sec t="Awaiting payout" r={<Chip c="wa">{cs.length}</Chip>} />{cs.map(l => <PayRow key={l.id} l={l} />)}</>}
    {rp.length > 0 && <><Sec t="Repayments to confirm" r={<Chip c="ok">{rp.length}</Chip>} />{rp.map(r => <ConfirmCard key={r.id} r={r} />)}</>}
    {sg.length > 0 && <><Sec t="Waiting for members to sign" /><div className="card">{sg.map(l => <div className="tx" key={l.id}><Av n={H.U(l.member_id).full_name} c="sm" />
      <div className="bd"><b>{H.U(l.member_id).full_name}</b><span className="mu sm">{fm(l.principal)} · approved, not signed yet</span></div>
      <button className="txt sm" onClick={() => reject(l)}>Cancel</button></div>)}</div></>}
    {q.length > 0 && <><Sec t="Queued" r={<Chip>{q.length}</Chip>} /><div className="card">
      <p className="mu sm">Needs {fm(need)} · free {fm(fs.free || 0)}{need > (fs.free || 0) ? ' · top up ' + fm(need - (fs.free || 0)) + ' to clear it' : ''}</p>
      {q.map((l, i) => <div className="tx" key={l.id}><Av n={H.U(l.member_id).full_name} c="sm" /><div className="bd"><b>#{i + 1} {H.U(l.member_id).full_name}</b><span className="mu sm">{fm(l.principal)} · expires {fd(l.queue_expires_at)}</span></div>
        <button className="ghost cp" aria-label="Move up" onClick={() => act('queue_move', { lid: l.id, dir: -1 })}><Ic n="up" s={16} /></button>
        <button className="ghost cp" aria-label="Move down" onClick={() => act('queue_move', { lid: l.id, dir: 1 })}><Ic n="down" s={16} /></button></div>)}</div></>}
  </>;
}

// ---------------- Members
function MemberCard({ m }) {
  const { D, H, ask, act } = useApp(); const pdf = usePdf();
  const [lim, setLim] = useState(''), [show, setShow] = useState(false);
  const ll = D.loans.find(l => l.member_id === m.id && LIVE.includes(l.status));
  const lo = D.loans.find(x => x.member_id === m.id && OPEN.includes(x.status));
  const rk = m.status !== 'active' || (lo && lo.status !== 'active') ? 'bad' : lo && dd(lo.due_date) <= 3 ? 'wa' : '';
  const setLimit = () => ask(() => {
    const a = toPaise(lim); if (a <= 0) return 'Enter the new limit in rupees.';
    return { t: 'Change ' + first(m.full_name) + "'s limit?", ok: 'Change limit', b: <><div className="box"><Kv a="Current" b={fm(m.current_limit)} /><Kv a="New" b={fm(a)} c="tot" /></div>
      <p className="mu">They will get a notification. This is recorded in limit history.</p></>, run: async () => { if (await act('set_limit', { mid: m.id, amt: a }, 'Limit updated.')) setLim(''); } };
  });
  const setStatus = v => {
    const T = { suspended: ['Suspend', 'They cannot request new loans until you reinstate them. They can still repay.'], blocked: ['Block', 'They cannot request new loans. Use this for serious problems.'], active: ['Reinstate', 'They can request loans again.'] }[v];
    ask({ t: T[0] + ' ' + m.full_name + '?', b: <p>{T[1]}</p>, ok: T[0], no: 'Go back', bad: v !== 'active', run: () => act('set_status', { mid: m.id, st: v }, 'Member updated.') });
  };
  return <div className="card"><div className="tx"><Av n={m.full_name} /><div className="bd"><b>{m.full_name} <span className={'rdot ' + rk} role="img" aria-label={rk === 'bad' ? 'High risk' : rk === 'wa' ? 'Watch' : 'Good standing'} /></b>
    <span className="mu sm"><button className="mask" title="Tap to show" onClick={() => setShow(true)}>{show ? m.mobile || '' : maskMob(m.mobile)}</button> · {upiTail(m.upi_id)}</span></div>
    <Chip c={m.status === 'active' ? 'ok' : 'bad'}>{m.status}</Chip></div>
    <div className="box"><Kv a="Limit" b={fm(m.current_limit)} /><Kv a="Live loan" b={ll ? NM[ll.status] + ' · ' + fm(OPEN.includes(ll.status) ? H.outP(ll) + H.lfDue(ll) : ll.principal) : 'None'} /><Kv a="Record" b={H.onTime(m.id)} /></div>
    <details><summary>Manage</summary><label className="f mt0" htmlFor={'lm' + m.id}>New limit (₹)</label>
      <div className="row nw mt0"><input id={'lm' + m.id} type="number" inputMode="decimal" placeholder={String(m.current_limit / 100)} value={lim} onChange={e => setLim(e.target.value)} /><button className="sec2" onClick={setLimit}>Change</button></div>
      <div className="row">{m.status === 'active' ? <><button className="ghost cp" onClick={() => setStatus('suspended')}>Suspend</button><button className="ghost cp" onClick={() => setStatus('blocked')}>Block</button></>
        : <><button className="sec2 cp" onClick={() => setStatus('active')}>Reinstate</button>{m.status !== 'blocked' && <button className="ghost cp" onClick={() => setStatus('blocked')}>Block</button>}</>}
        <button className="ghost cp" onClick={() => pdf('statement', m.id)}><Ic n="download" s={16} />Statement</button></div>
      <p className="help">UPI ID <Mono>{m.upi_id}</Mono> · Mobile <Mono>{m.mobile || '–'}</Mono></p></details></div>;
}

function Members() {
  const { D, ui, setUi, act } = useApp();
  const ms = D.pr.filter(m => m.role === 'member'), act0 = (D.iv || []).find(i => i.status === 'open' && Date.parse(i.expires_at) > Date.now());
  const wa = act0 ? 'https://wa.me/?text=' + encodeURIComponent('Join my Emerger Loan circle. Open ' + location.origin + ' , sign in with Google and use invite code ' + act0.code + ' (valid until ' + fd(act0.expires_at) + ').') : '';
  const { mq, mf } = ui;
  let L = ms.filter(m => !mq || (m.full_name + ' ' + (m.mobile || '') + ' ' + m.upi_id).toLowerCase().includes(mq.toLowerCase()));
  if (mf === 'overdue') L = L.filter(m => D.loans.some(l => l.member_id === m.id && ['overdue', 'defaulted'].includes(l.status))); else if (mf !== 'all') L = L.filter(m => m.status === mf);
  return <>
    <div className="card mt"><h2>Invite a member</h2>
      {act0 ? <><div className="code"><b>{act0.code}</b><div className="mu sm">Expires {fdy(act0.expires_at)}</div></div>
        <div className="row"><CopyBtn v={act0.code} l="Copy code" /><a className="btn ghost cp" href={wa} target="_blank" rel="noopener noreferrer"><Ic n="share" s={16} />Share on WhatsApp</a></div></>
        : <p className="mu sm">Codes work once and expire after 7 days.</p>}
      <button className={(act0 ? 'sec2 ' : '') + 'blk mt'} onClick={() => act('create_invite', {}, 'Invite code created. Share it within 7 days.')}><Ic n="plus" s={18} />{act0 ? 'New code' : 'Create invite code'}</button>
      {(D.iv || []).length > 0 && <details className="mt"><summary>Code history</summary>{D.iv.slice(0, 10).map(i => {
        const ex = i.status === 'open' && Date.parse(i.expires_at) <= Date.now();
        return <div className="kv" key={i.code}><span className="mono">{i.code}</span><b><Chip c={i.status === 'used' ? 'ok' : i.status === 'open' && !ex ? 'in' : ''}>{ex ? 'expired' : i.status}</Chip></b></div>;
      })}</details>}</div>
    <Sec t="Members" r={<Chip>{ms.length}</Chip>} />
    <input id="msq" type="search" placeholder="Search name, mobile or UPI" aria-label="Search members" value={mq} autoComplete="off" onChange={e => setUi(u => ({ ...u, mq: e.target.value }))} />
    <div className="seg mt">{[['all', 'All'], ['active', 'Active'], ['overdue', 'Overdue'], ['suspended', 'Suspended'], ['blocked', 'Blocked']].map(([k, t]) =>
      <button key={k} className={mf === k ? 'on' : ''} aria-pressed={mf === k} onClick={() => setUi(u => ({ ...u, mf: k }))}>{t}</button>)}</div>
    {L.length ? L.map(m => <MemberCard key={m.id} m={m} />) : <div className="card"><Empty t={ms.length ? 'No members match.' : 'Invite your first member to get started.'} k="users" /></div>}
  </>;
}

// ---------------- Pool
function Pool() {
  const { D, H, ui, setUi, ask, act, say } = useApp(); const pdf = usePdf();
  const [v, setV] = useState('');
  const fs = D.fs || {}, lf = ui.lf, L = D.led.filter(x => lf === 'all' || x.account === lf), lent = fs.outstanding || 0, free = Math.max(0, fs.free || 0), res = Math.max(0, (fs.pool || 0) - (fs.free || 0)), tot = lent + (fs.pool || 0), pc = x => tot ? x * 100 / tot : 0, od = overdueAmt(D, H);
  const move = k => ask(() => {
    const a = toPaise(v); if (a <= 0) return 'Enter an amount first.';
    if (k === 'withdrawal' && a > (fs.free || 0)) return 'Withdraw blocked: only ' + fm(fs.free || 0) + ' is free. The rest is lent out or reserved for approved loans.';
    if (k === 'revenue_to_pool' && a > (fs.revenue || 0)) return 'Only ' + fm(fs.revenue || 0) + ' of revenue is available.';
    const T = { topup: ['Top up the pool by ' + fm(a) + '?', 'Pool', '+' + fm(a)], withdrawal: ['Withdraw ' + fm(a) + ' from the pool?', 'Pool', '−' + fm(a)], revenue_to_pool: ['Move ' + fm(a) + ' of revenue to the pool?', 'Revenue → Pool', fm(a)] }[k];
    return { t: T[0], ok: 'Confirm', b: <><div className="box"><Kv a="Ledger line" b={T[1]} /><Kv a="Amount" b={T[2]} c="tot" /></div><p className="mu">This only updates your records. The app cannot move real money.</p></>,
      run: async () => { if (await act('owner_cash', { kind: k, amt: a }, 'Pool updated and recorded in the ledger.')) setV(''); } };
  });
  const ledgerPdf = async () => { try { const rows = await api.exportTable('ledger_entries', 5000); await pdf('ledger', null, { rows }); } catch (e) { say(e.message); } };
  return <>
    <section className="hero"><div className="lb"><span>Total pool</span><span className="gl">Revenue {fm(fs.revenue || 0)}</span></div><Big a={tot} />
      <div className="stack" role="img" aria-label={`Lent ${fm(lent)}, reserved ${fm(res)}, free ${fm(free)}`}><i className="a" style={{ width: pc(lent) + '%' }} /><i className="b" style={{ width: pc(res) + '%' }} /></div>
      <div className="ft"><span>Lent {fm(lent)}</span>{res > 0 && <span>Reserved {fm(res)}</span>}<span>Free {fm(free)}</span></div></section>
    <div className="tiles"><div className="tile"><span>Revenue</span><b>{fm(fs.revenue || 0)}</b></div><div className={'tile' + (od ? ' bad' : '')}><span>At risk</span><b>{fm(od)}</b></div>
      <div className="tile"><span>Members</span><b>{D.pr.filter(m => m.role === 'member').length}</b></div></div>
    <div className="card"><h2>Move money</h2><label className="f mt0 cn" htmlFor="pa">Amount</label><AmountField id="pa" value={v} onChange={setV} />
      <div className="two"><button onClick={() => move('topup')}><Ic n="plus" s={18} />Top up</button><button className="sec2" onClick={() => move('withdrawal')}><Ic n="minus" s={18} />Withdraw</button></div>
      <button className="ghost blk mt" onClick={() => move('revenue_to_pool')}><Ic n="refresh" s={18} />Revenue to pool</button>
      <p className="help cn">These update your records only. The app cannot move real money.</p></div>
    <Sec t="Ledger" r={<Chip i="lock">Insert-only</Chip>} />
    <div className="seg">{[['all', 'All'], ['pool', 'Pool'], ['revenue', 'Revenue']].map(([k, t]) => <button key={k} className={lf === k ? 'on' : ''} aria-pressed={lf === k} onClick={() => setUi(u => ({ ...u, lf: k }))}>{t}</button>)}</div>
    <div className="card">{L.length ? L.map(x => <div className="tx" key={x.id}><Ibb n={x.amount >= 0 ? 'down' : 'up'} c={x.amount >= 0 ? 'ok' : 'bad'} />
      <div className="bd"><b>{LT[x.entry_type] || x.entry_type}{x.member_id ? ' · ' + first(H.U(x.member_id).full_name) : ''}</b><span className="mu sm">{x.account}{x.loan_id ? ' · loan #' + x.loan_id : ''} · {fd(x.created_at)}</span></div>
      <div className="rt"><b className={x.amount >= 0 ? 'pos' : 'neg'}>{(x.amount >= 0 ? 'In ' : 'Out ') + fm(Math.abs(x.amount))}</b></div></div>) : <Empty t="No entries yet." k="wallet" />}
      <p className="help cn">Entries cannot be edited or deleted. Showing the latest 30.</p>
      <div className="two"><button className="ghost" onClick={ledgerPdf}><Ic n="download" s={18} />Ledger PDF</button><CsvBtn /></div></div>
  </>;
}
function useCsv() {
  const { say, setBusy } = useApp();
  return async () => {
    setBusy(true);
    try {
      const T = ['loans', 'repayments', 'late_fees', 'ledger_entries', 'limit_history', 'audit_log', 'profiles'];
      const data = await Promise.all(T.map(t => api.exportTable(t)));
      download(new Blob([toCsv(T.map((t, i) => [t, data[i]]))], { type: 'text/csv' }), 'emerger-backup-' + ist() + '.csv');
      setBusy(false); say('Backup downloaded. Keep it somewhere safe and private.', 's');
    } catch (e) { setBusy(false); say(e.message); }
  };
}
const CsvBtn = () => { const csv = useCsv(); return <button className="ghost" onClick={csv}><Ic n="download" s={18} />CSV</button>; };

// ---------------- Reports
function Reports() {
  const { D, H } = useApp();
  const fs = D.fs || {}, op = D.loans.filter(l => OPEN.includes(l.status)), cl = D.loans.filter(l => l.status === 'closed'), dis = D.loans.filter(l => l.disbursed_at), tot = (fs.pool || 0) + (fs.outstanding || 0);
  const rN = cl.length ? R(cl.filter(l => l.closed_on_time).length * 100 / cl.length) : null, uN = tot > 0 ? R((fs.outstanding || 0) * 100 / tot) : null, dN = dis.length ? R(D.loans.filter(l => l.status === 'defaulted').length * 100 / dis.length) : null;
  const lateL = op.filter(l => l.status !== 'active'), avgL = lateL.length ? R(lateL.reduce((s, l) => s + Math.max(0, -dd(l.due_date)), 0) / lateL.length) : 0;
  const kp = (v, t, c) => <div className={'tile' + (c ? ' ' + c : '')} key={t}><span>{t}</span><b>{v}</b></div>;
  const B = [['Current', op.filter(l => l.status === 'active')], ['1–7 days late', lateL.filter(l => l.status === 'overdue' && -dd(l.due_date) <= 7)], ['8+ days late', lateL.filter(l => l.status === 'overdue' && -dd(l.due_date) > 7)], ['Defaulted', op.filter(l => l.status === 'defaulted')]]
    .map(([k, ls]) => [k, ls.reduce((s, l) => s + H.outP(l), 0), ls.length]), bt = B.reduce((s, b) => s + b[1], 0) || 1, cls = ['a', 'b', 'c', 'd'];
  return <>
    <div className="kpis mt">{kp(rN === null ? '–' : rN + '%', 'On-time rate', rN !== null && rN < 95 ? 'bad' : '')}{kp(dN === null ? '–' : dN + '%', 'Default rate', dN ? 'bad' : '')}
      {kp(uN === null ? '–' : uN + '%', 'Pool utilisation')}{kp(avgL + ' days', 'Avg days late')}{kp(fm(fs.outstanding || 0), 'Outstanding')}{kp(fm((fs.fees || 0) + (fs.late_fees || 0)), 'Fee revenue')}</div>
    <Sec t="Ageing of money lent" /><div className="card">
      <div className="stack" role="img" aria-label={B.map(b => b[0] + ' ' + fm(b[1])).join(', ')}>{B.map((b, i) => <i key={i} className={cls[i]} style={{ width: b[1] * 100 / bt + '%' }} />)}</div>
      <div className="lg">{B.map((b, i) => <span key={i}><i className={'k' + i} />{b[0]} {fm(b[1])}</span>)}</div>
      <details className="mt"><summary>Show as table</summary><table><tbody><tr><th>Bucket</th><th className="n">Loans</th><th className="n">Amount</th></tr>
        {B.map(b => <tr key={b[0]}><td>{b[0]}</td><td className="n">{b[2]}</td><td className="n">{fm(b[1])}</td></tr>)}</tbody></table></details></div>
    <Sec t="Member record" /><div className="card"><div className="sc" tabIndex={0} role="region" aria-label="Member record table"><table><tbody>
      <tr><th>Member</th><th className="n">On time</th><th className="n">Limit</th><th className="n">Overdue</th></tr>
      {D.pr.filter(m => m.role === 'member').map(m => {
        const c = D.loans.filter(l => l.member_id === m.id && l.status === 'closed'), ot = c.filter(l => l.closed_on_time).length, o2 = lateL.filter(l => l.member_id === m.id).reduce((s, l) => s + H.outP(l), 0);
        return <tr key={m.id}><td>{m.full_name}</td><td className="n">{c.length ? ot + '/' + c.length : '–'}</td><td className="n">{fm(m.current_limit)}</td><td className={'n' + (o2 ? ' neg' : '')}>{fm(o2)}</td></tr>;
      })}</tbody></table></div></div>
    <Sec t="At risk" /><div className="card">{lateL.length ? lateL.map(l => <div className="tx" key={l.id}><Ibb n="alert" c="bad" /><div className="bd"><b>{H.U(l.member_id).full_name}</b>
      <span className="mu sm">{fm(H.outP(l))} unpaid · {Math.max(0, -dd(l.due_date))} days late · late fees {fm(H.lfDue(l))}</span></div><Tag l={l} /></div>) : <Empty t="No overdue loans." k="inbox" />}</div>
  </>;
}

// ---------------- More: rules, housekeeping, audit log, security
const AUD = (a, D) => {
  const x = a.details || {}, id = a.target_id;
  return ({ approve_loan: 'You approved loan #' + id, reject_loan: 'You declined or cancelled loan #' + id, mark_paid: 'You marked loan #' + id + ' as paid' + (x.utr ? ' (UTR ' + x.utr + ')' : ''),
    confirm_repayment: 'You confirmed repayment #' + id, reject_repayment: 'You rejected repayment #' + id, set_limit: 'You changed a limit' + (x.old != null ? ' ' + fm(x.old) + ' → ' + fm(x.new) : ''),
    set_status: 'You set ' + ((D.pr.find(p => p.id === a.target_id) || {}).full_name || 'a member') + ' to ' + (x.status || ''), topup: 'You topped up the pool by ' + fm(x.amount), withdrawal: 'You withdrew ' + fm(x.amount),
    revenue_to_pool: 'You moved ' + fm(x.amount) + ' of revenue to the pool', update_setting: 'You changed ' + (x.key || 'a rule') })[a.action] || a.action + ' ' + (a.target_table || '') + ' ' + id;
};

function Rules() {
  const { D, ask, act, say, load } = useApp();
  const [vals, setVals] = useState(() => Object.fromEntries(SETS.map(s => [s[0], String(D.set[s[0]] / s[2])])));
  const parsed = s => Math.round(parseFloat(vals[s[0]]) * s[2]);
  const review = () => ask(() => {
    const ch = [];
    for (const s of SETS) { const v = parsed(s); if (!Number.isFinite(v) || v < 0) return s[1] + ': enter a valid number.'; if (v !== D.set[s[0]]) ch.push(s); }
    if (!ch.length) return 'No changes to save.';
    return { t: 'Save ' + ch.length + ' rule change' + (ch.length > 1 ? 's' : '') + '?', ok: 'Save rules',
      b: <><div className="box">{ch.map(s => <div className="kv" key={s[0]}><span>{s[1]} <b>{setFmt(s, D.set[s[0]])} → {setFmt(s, parsed(s))}</b></span></div>)}</div>
        <p className="mu">Applies to new loans and future fees only. Loans already made keep their terms.</p></>,
      run: async () => {
        for (const [i, s] of ch.entries()) {
          const last = i === ch.length - 1;
          if (!await act('update_setting', { k: s[0], v: parsed(s) }, last ? 'Rules saved (' + ch.length + ' changed).' : null, { reload: last })) { await load(); return; }
        }
      } };
  });
  return <div className="card"><p className="mu sm">Changes apply to new loans and future fees. Loans already made keep their terms.</p>
    {SETS.map(s => { const [k, l, , u, h] = s, v = parsed(s); return <div className="setrow" key={k}><div className="r"><label htmlFor={'s_' + k}>{l}</label>
      <span className="u">{u === '₹' && <span className="mu">₹</span>}<input id={'s_' + k} type="number" inputMode="decimal" step="any" min="0" value={vals[k]} onChange={e => setVals(x => ({ ...x, [k]: e.target.value }))} />{u !== '₹' && <span className="mu sm">{u}</span>}</span></div>
      <p className="help" id={'sh_' + k}>{h(Number.isFinite(v) && v >= 0 ? v : D.set[k])}</p></div>; })}
    <button className="blk mt" onClick={review}>Review changes</button></div>;
}

function Settings() {
  const { D, ask, act } = useApp(); const csv = useCsv();
  const daily = () => ask({ t: 'Run the daily job now?', ok: 'Run now', b: <p>Marks overdue loans, adds late fees, expires old requests and sends reminders. Safe to run more than once a day.</p>,
    run: () => act('daily_job', {}, 'Daily job ran.') });
  return <>
    <Sec t="Rules" /><Rules key={JSON.stringify(D.set)} />
    <Sec t="Housekeeping" /><div className="card"><button className="lrow" onClick={daily}><Ibb n="bolt" c="in" /><span>Run daily job now<br /><small className="mu">Runs by itself at midnight IST</small></span></button>
      <button className="lrow" onClick={csv}><Ibb n="download" c="gr" /><span>Download CSV backup</span></button><div className="note bad">Backups contain personal data. Keep them private.</div></div>
    <Sec t="Audit log" /><div className="card">{D.au.length ? D.au.map(a => <details className="hist" key={a.id}><summary><Ibb n="shield" c="gr" /><div className="bd"><b>{AUD(a, D)}</b><span className="mu sm">{fdt(a.created_at)}</span></div></summary>
      <pre className="mono sm raw">{JSON.stringify({ action: a.action, target: a.target_table + ' ' + a.target_id, details: a.details })}</pre></details>) : <Empty t="Nothing yet." />}</div>
    <Sec t="Security" /><Security /></>;
}
