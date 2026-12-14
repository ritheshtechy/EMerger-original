// Header, bottom tabs, toast, offline bar and the sheets (confirm, notifications, fees, PIN lock).
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { Ic, Ring } from './icons';
import { Av, Ibb, Kv, Empty } from './ui';
import { fm, fdt, first, ist, R } from '../lib/format';
import { checkPin, pinLen, hasPin } from '../lib/pin';

const MT = [['home', 'Home', 'home'], ['loan', 'Loan', 'file'], ['history', 'History', 'history'], ['profile', 'Profile', 'user']];
const OT = [['inbox', 'Inbox', 'inbox'], ['members', 'Members', 'users'], ['pool', 'Pool', 'wallet'], ['reports', 'Reports', 'chart'], ['settings', 'More', 'gear']];
const TITLE = { home: 'Home', loan: 'Your loan', history: 'History', profile: 'Profile', inbox: 'Inbox', members: 'Members', pool: 'Pool', reports: 'Reports', settings: 'More' };

const seenKey = id => 'emerger-nt:' + id;
const seen = id => { try { return +localStorage.getItem(seenKey(id)) || 0; } catch { return 0; } };
export const inboxN = D => D.loans.filter(l => ['pending_owner_approval', 'awaiting_payout'].includes(l.status)).length + D.reps.filter(r => r.status === 'pending').length;

export function TopBar() {
  const { me, D, tab, sheet, setSheet, locked, setLocked, go, say } = useApp();
  if (!me || !me.mobile || locked) return null;
  const u = D && sheet !== 'notif' ? D.nt.filter(n => n.id > seen(me.id)).length : 0;
  const openBell = () => {
    if (sheet === 'notif') { setSheet(null); return; }
    setSheet('notif');
  };
  const lock = () => {
    if (hasPin(me.id)) setLocked(true);
    else { go(me.role === 'owner' ? 'settings' : 'profile', { showPin: true }); say('Set a PIN below to use the lock.', 'i'); }
  };
  return <header id="top"><div className="in"><span><Av n={me.full_name} /></span>
    <span className="ttl"><span>{'Hi ' + first(me.full_name) + (me.role === 'owner' ? ' · Owner' : '')}</span><b>{TITLE[tab] || ''}</b></span><span className="sp" />
    {D && <button className="cb" onClick={openBell} aria-label={'Notifications' + (u ? ', ' + (u > 9 ? '9+' : u) + ' unread' : '')}><Ic n="bell" s={22} />{u > 0 && <span className="dot" aria-hidden="true">{u > 9 ? '9+' : u}</span>}</button>}
    <button className="cb" onClick={lock} aria-label="Lock app"><Ic n="lock" s={21} /></button></div></header>;
}

export function Nav() {
  const { me, D, tab, go, locked } = useApp();
  useEffect(() => { document.body.classList.toggle('nonav', !(me && !locked && D && me.mobile)); });
  if (!me || locked || !D || !me.mobile) return null;
  const T = me.role === 'owner' ? OT : MT, n = inboxN(D);
  return <nav id="nav" aria-label="Main"><div className="in">{T.map(([k, t, i]) =>
    <button key={k} className={k === tab ? 'on' : ''} aria-current={k === tab ? 'page' : undefined} onClick={() => go(k)}>
      <Ic n={i} s={24} />{t}{k === 'inbox' && n > 0 && <span className="dot">{n}</span>}</button>)}</div></nav>;
}

export function Toast() {
  const { toast, busy, say } = useApp();
  let c = null;
  if (busy) c = <div className="bn l"><span className="spin" />Working…</div>;
  else if (toast) {
    const k = toast.kind;
    c = <div className={'bn ' + k} role={k === 'e' ? 'alert' : 'status'} onClick={() => say('')}>
      <Ic n={k === 's' ? 'check' : k === 'i' ? 'info' : 'alert'} s={20} />
      <span>{k === 'e' && toast.srv ? <><b>Couldn't complete that</b>{toast.msg}<small>Nothing was changed.</small></> : toast.msg}</span></div>;
  }
  return <div id="banner-zone" role="status" aria-live="polite">{c}</div>;
}

export function OffBar() {
  const { off, backOn, upd } = useApp();
  return <div id="offbar" aria-live="polite">
    {off ? <div className="offbar">You're offline. Showing saved data. Money actions are paused.</div> : backOn ? <div className="offbar on">Back online</div> : null}
    {upd && <div className="w"><button className="updbar" onClick={() => location.reload()}><Ic n="refresh" s={18} />New version ready, tap to refresh</button></div>}</div>;
}

// Bottom sheet wrapper: closes on backdrop click and Escape, focuses the first [data-focus] element
export function Sheet({ id, label, labelledBy, onClose, children, className = 'sheet' }) {
  const ref = useRef(null);
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    const f = ref.current && ref.current.querySelector('[data-focus]'); if (f) setTimeout(() => f.focus(), 50);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  return <div className="md" id={id} role="dialog" aria-modal="true" aria-label={label} aria-labelledby={labelledBy} ref={ref}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}><div className={className}>{children}</div></div>;
}

export function ConfirmSheet() {
  const { cf, setCf } = useApp();
  if (!cf) return null;
  const close = () => setCf(null);
  return <Sheet id="modal-cf" labelledBy="cf-t" onClose={close}><div className="grab" /><h2 id="cf-t">{cf.t}</h2>{cf.b}
    <div className="two"><button className="ghost" onClick={close}>{cf.no || 'Cancel'}</button>
      <button className={cf.bad ? 'bad' : ''} data-focus data-ok="1" onClick={async () => { setCf(null); await cf.run(); }}>{cf.ok}</button></div></Sheet>;
}

export function NotifSheet() {
  const { sheet, setSheet, D, me } = useApp();
  const [was, setWas] = useState(Infinity);
  useEffect(() => {
    if (sheet !== 'notif' || !me) return;
    setWas(seen(me.id));
    if (D && D.nt.length) try { localStorage.setItem(seenKey(me.id), Math.max(...D.nt.map(n => n.id))); } catch { /* */ }
  }, [sheet]); // eslint-disable-line react-hooks/exhaustive-deps
  if (sheet !== 'notif' || !D) return null;
  const td = ist(), isT = n => new Date(n.created_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === td;
  const T = D.nt.filter(isT), E = D.nt.filter(n => !isT(n));
  const it = n => <div key={n.id} className={'it' + (n.id > was ? ' nw' : '')}><Ibb n="bell" c="in" /><div><b>{n.title}</b><span>{n.body}</span><div className="mu sm">{fdt(n.created_at)}</div></div></div>;
  return <Sheet id="modal-nt" labelledBy="nt-t" className="sheet notif" onClose={() => setSheet(null)}><div className="grab" />
    <div className="row sb nw mt0"><h2 id="nt-t">Notifications</h2><button className="txt" onClick={() => setSheet(null)}>Close</button></div>
    {T.length > 0 && <><p className="grp">Today</p>{T.map(it)}</>}{E.length > 0 && <><p className="grp">Earlier</p>{E.map(it)}</>}
    {!D.nt.length && <Empty t="Nothing yet." k="inbox" />}</Sheet>;
}

export function FeesSheet() {
  const { sheet, setSheet, D } = useApp();
  if (sheet !== 'fees') return null;
  const S = D && D.set && D.set.fee_rate_bps ? D.set : { fee_rate_bps: 500, term_days: 30, grace_days: 7, late_fee_rate_bps_per_day: 40, late_fee_max_days: 30 }, f = R(100000 * S.fee_rate_bps / 10000);
  return <Sheet id="modal-fees" labelledBy="fees-t" onClose={() => setSheet(null)}><div className="grab" /><h2 id="fees-t">How fees work</h2>
    <div className="box"><Kv a="Processing fee" b={S.fee_rate_bps / 100 + '% of the loan, once, at payout'} /><Kv a="Repayment fee" b="None" /><Kv a="Interest" b="None" />
      <Kv a="Term" b={S.term_days + ' days'} /><Kv a="Grace period" b={S.grace_days + ' days after the due date'} />
      <Kv a="Late fee" b={S.late_fee_rate_bps_per_day / 100 + '% of unpaid principal per day, up to ' + S.late_fee_max_days + ' days'} /></div>
    <p className="mu">Example: borrow ₹1,000. The fee is {fm(f)}, you receive {fm(100000 - f)} and repay ₹1,000.</p>
    <button className="blk mt" data-focus onClick={() => setSheet(null)}>Got it</button></Sheet>;
}

// Full-screen PIN pad. 5 wrong tries sign out. Locks after 5 minutes idle.
export function PinLock() {
  const { me, locked, setLocked, signOut, say } = useApp();
  const [buf, setBuf] = useState(''), [err, setErr] = useState(''), [fails, setFails] = useState(0), busyRef = useRef(false);
  // idle timer
  useEffect(() => {
    if (!me || locked) return;
    let t;
    const bump = () => { clearTimeout(t); if (hasPin(me.id)) t = setTimeout(() => setLocked(true), 300000); };
    const ev = ['click', 'keydown', 'mousemove', 'touchstart'];
    ev.forEach(e => document.addEventListener(e, bump, { passive: true })); bump();
    return () => { clearTimeout(t); ev.forEach(e => document.removeEventListener(e, bump)); };
  }, [me, locked, setLocked]);
  const n = me ? pinLen(me.id) : 0;
  const tryPin = async b => {
    if (busyRef.current) return; busyRef.current = true;
    let ok = false; try { ok = b.length >= 4 && await checkPin(me.id, b); } catch { /* */ }
    busyRef.current = false;
    if (ok) { setLocked(false); setFails(0); setBuf(''); setErr(''); say(''); return; }
    const f = fails + 1; setBuf('');
    if (f >= 5) { setFails(0); setErr(''); await signOut(); return; }
    setFails(f); setErr('Wrong PIN');
  };
  const key = k => {
    if (!locked || busyRef.current) return;
    if (k === 'del') { setBuf(b => b.slice(0, -1)); setErr(''); return; }
    if (k === 'ok') { tryPin(buf); return; }
    if (buf.length >= 8) return;
    const b = buf + k; setBuf(b); setErr('');
    if (n && b.length === n) tryPin(b);
  };
  const keyRef = useRef(key); keyRef.current = key;
  useEffect(() => {
    if (!locked) return;
    const h = e => { if (/^\d$/.test(e.key)) keyRef.current(e.key); else if (e.key === 'Backspace') keyRef.current('del'); else if (e.key === 'Enter' && !n) keyRef.current('ok'); };
    document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h);
  }, [locked, n]);
  if (!locked || !me) return null;
  const len = n || 8;
  return <div className="md full" id="modal-pin" role="dialog" aria-modal="true" aria-label="App locked"><div className="sheet">
    <div className="mark" style={{ justifyContent: 'center', color: '#fff', marginBottom: 24 }}><Ring /><b>Emerger</b></div>
    <h2 style={{ fontSize: '1.3rem' }}>Enter your PIN</h2>
    <div className={'dots' + (err ? ' err' : '')} aria-label={buf.length + ' digits entered'}>{Array.from({ length: len }, (_, i) => <i key={i} className={i < buf.length ? 'on' : ''} />)}</div>
    <div className="sm" role="alert" style={{ minHeight: 22, fontWeight: 700, color: '#FFE0DB' }}>{err ? err + ' · ' + (5 - fails) + ' tries left' : ''}</div>
    <div className="pad">{[1, 2, 3, 4, 5, 6, 7, 8, 9].map(k => <button key={k} type="button" onClick={() => key(String(k))}>{k}</button>)}
      {n ? <button type="button" className="x" tabIndex={-1} aria-hidden="true" /> : <button type="button" aria-label="Unlock" onClick={() => key('ok')}><Ic n="check" s={26} /></button>}
      <button type="button" onClick={() => key('0')}>0</button><button type="button" aria-label="Delete" onClick={() => key('del')}><Ic n="x" s={24} /></button></div>
    <button className="gb" onClick={signOut}>Forgot PIN? Sign out</button></div></div>;
}
