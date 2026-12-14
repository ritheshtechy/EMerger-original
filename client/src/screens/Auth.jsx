// Sign-in, join with invite code, owner setup, and "add your mobile" for older profiles.
import { useState } from 'react';
import { useApp } from '../store';
import { Ring, GoogleG } from '../components/icons';
import { Ibb } from '../components/ui';
import { VAL, cleanMobile } from '../lib/format';
import { api } from '../lib/api';

function Splash({ t, sub, prog, children }) {
  return <div className="splash"><div className="top"><div className="mark"><Ring /><b>Emerger</b></div>
    {prog ? <div className="prog" aria-hidden="true">{[0, 1, 2].map(i => <i key={i} className={i < prog ? 'on' : ''} />)}</div> : null}
    <h1>{t}</h1><p>{sub}</p></div><div className="pnl">{children}</div></div>;
}

export function Login() {
  const { setSheet, say } = useApp();
  return <Splash t="A private lending circle for people you trust." sub="Clear terms, signed agreements and a ledger nobody can edit.">
    <div className="feat"><Ibb n="shield" /><div><b>No passwords</b><span>Sign in with your Google account</span></div></div>
    <div className="feat"><Ibb n="wallet" c="ok" /><div><b>No surprises</b><span>See the fee, what you receive and what you repay before you ask</span></div></div>
    <div className="feat"><Ibb n="file" c="in" /><div><b>Signed agreements</b><span>Read and e-sign every loan in the app</span></div></div>
    <button className="gbtn blk mt" onClick={async () => { say('Opening Google…', 'i'); try { await api.google(); } catch (e) { say(e.message); } }}><GoogleG />Continue with Google</button>
    <p className="mu sm cn" style={{ marginTop: 14 }}>Invite-only. You need an invite code from the owner to join.</p>
    <button type="button" className="txt blk sm" onClick={() => setSheet('fees')}>How fees work</button></Splash>;
}

// Field with inline validation on blur (never blocks typing)
function Fld({ id, label, help, pre, f, set, err, blur, ...rest }) {
  const input = <input id={id} aria-describedby={'h_' + id} aria-invalid={err ? 'true' : 'false'} value={f[id]} onChange={e => set(id, e.target.value)} onBlur={() => blur(id)} {...rest} />;
  return <><label className="f" htmlFor={id}>{label}</label>{pre ? <div className="pfx"><span>{pre}</span>{input}</div> : input}
    <div className={'help' + (err ? ' bad' : '')} id={'h_' + id}>{err || help}</div></>;
}
function useForm(keys) {
  const [f, setF] = useState(Object.fromEntries(keys.map(k => [k, ''])));
  const [err, setErr] = useState({});
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const blur = k => VAL[k] && setErr(e => ({ ...e, [k]: VAL[k](f[k]) }));
  const check = () => { const e = Object.fromEntries(keys.map(k => [k, VAL[k] ? VAL[k](f[k]) : ''])); setErr(e); return !Object.values(e).some(Boolean); };
  return { f, set, err, blur, check };
}

export function Join() {
  const { isOwnerMail: ow, act, enter, signOut, say } = useApp();
  const F = useForm(ow ? ['nm', 'mob', 'up'] : ['ic', 'nm', 'mob', 'up']);
  const p = { f: F.f, set: F.set, blur: F.blur };
  const go = async () => {
    if (!F.check()) { say('Please fix the highlighted fields.'); return; }
    const args = { nm: F.f.nm.trim(), upi: F.f.up.trim(), mob: cleanMobile(F.f.mob) };
    const ok = ow ? await act('claim_owner', args, null, { reload: false }) : await act('join_app', { ...args, ic: F.f.ic.trim() }, null, { reload: false });
    if (ok) { await enter(); if (!ow) say("You're in. Welcome to the circle.", 's'); }
  };
  return <Splash t={ow ? 'Set up your pool' : 'Join the circle'} sub={ow ? 'This Google account is the owner account.' : 'Enter the invite code the owner sent you.'} prog={2}>
    {!ow && <Fld id="ic" label="Invite code" help="Valid for 7 days from when it was made." err={F.err.ic} {...p} className="mono" autoCapitalize="characters" autoComplete="off" spellCheck="false" placeholder="A1B2C3D4E5F6" />}
    <Fld id="nm" label="Full name" help="" err={F.err.nm} {...p} autoComplete="name" placeholder="As on your bank account" />
    <Fld id="mob" label="Mobile number" help="Your unique ID in the app." pre="+91" err={F.err.mob} {...p} type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={14} placeholder="98765 43210" />
    <Fld id="up" label="UPI ID" help="Money is sent here." err={F.err.up} {...p} autoCapitalize="none" autoComplete="off" spellCheck="false" placeholder="name@bank" />
    <button className="blk mt" onClick={go}>{ow ? 'Create owner account' : 'Join the circle'}</button>
    <button className="txt blk" onClick={signOut}>Use another Google account</button></Splash>;
}

export function AddMobile() {
  const { act, enter, signOut, say } = useApp();
  const F = useForm(['mob']);
  const go = async () => {
    if (!F.check()) { say('Enter a valid 10 digit Indian mobile number.'); return; }
    if (await act('set_my_mobile', { mob: cleanMobile(F.f.mob) }, null, { reload: false })) await enter();
  };
  return <Splash t="Add your mobile number" sub="Each member has one unique number.">
    <Fld id="mob" label="Mobile number" help="It cannot be used by another account." pre="+91" err={F.err.mob} f={F.f} set={F.set} blur={F.blur} type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={14} placeholder="98765 43210" />
    <button className="blk mt" onClick={go}>Save and continue</button><button className="txt blk" onClick={signOut}>Sign out</button></Splash>;
}

export const Skeleton = () => <div className="skw"><div className="sk h" /><div className="sk c" /><div className="sk c" /></div>;
