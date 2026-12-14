// Small building blocks shared by all screens.
import { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { Ic, EmptyIcon } from './icons';
import { fm, sayM, ini, NM, SC, fd } from '../lib/format';

export const Av = ({ n, c }) => <span className={'av' + (c ? ' ' + c : '')} aria-hidden="true">{ini(n)}</span>;
export const Ibb = ({ n, c = '' }) => <span className={'ibb ' + c}><Ic n={n} s={c.includes('sm') ? 18 : 22} /></span>;
export const Kv = ({ a, b, c }) => <div className={'kv' + (c ? ' ' + c : '')}><span>{a}</span><b>{b}</b></div>;
export const Mono = ({ children }) => <span className="mono">{children}</span>;
export const Sec = ({ t, r }) => <div className="sec"><h2>{t}</h2>{r}</div>;
export const Chip = ({ c = '', i, children }) => <span className={'chip ' + c}>{i && <Ic n={i} s={13} />}{children}</span>;
export const Big = ({ a, label }) => <div className="big" aria-label={label || sayM(a)}>{fm(a)}</div>;
export const Empty = ({ t, k, children }) => <div className="empty"><EmptyIcon k={k} /><p>{t}</p>{children}</div>;

export function Tag({ l }) {
  const [c, i] = SC[l.status] || ['', ''], ot = l.status === 'closed' && l.closed_on_time;
  return <Chip c={ot ? 'gold' : c} i={i || undefined}>{ot ? 'Closed on time ↑' : NM[l.status]}</Chip>;
}

export async function copyText(v) {
  try { await navigator.clipboard.writeText(v); return true; } catch {
    const x = document.createElement('textarea'); x.value = v; x.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(x); x.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* */ } x.remove(); return ok;
  }
}
// Button that briefly shows "Copied" with a tick
function useFlash() {
  const [f, setF] = useState(null);
  useEffect(() => { if (!f) return; const t = setTimeout(() => setF(null), 1500); return () => clearTimeout(t); }, [f]);
  return [f, setF];
}
export function CopyBtn({ v, l = 'Copy UPI ID' }) {
  const [f, setF] = useFlash();
  if (!v) return null;
  return <button type="button" className="ghost cp" aria-label={l} onClick={async () => setF(await copyText(v) ? 'Copied' : 'Copy failed')}>
    <Ic n={f ? (f === 'Copied' ? 'check' : 'alert') : 'copy'} s={16} />{f || l}</button>;
}

const qrOf = t => { const q = qrcode(0, 'M'); q.addData(t); q.make(); return q; };
const qrBlob = url => new Promise(res => {
  const q = qrOf(url), n = q.getModuleCount(), k = 10, m = 4, sz = (n + 2 * m) * k, cv = document.createElement('canvas');
  cv.width = cv.height = sz; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, sz, sz); g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + m) * k, (r + m) * k, k, k);
  cv.toBlob(res, 'image/png');
});
export function Qr({ t }) {
  const src = useMemo(() => { try { return qrOf(t).createDataURL(4, 2); } catch { return ''; } }, [t]);
  const [f, setF] = useFlash();
  if (!src) return null;
  const share = async () => {
    try {
      const u = new URL(t.replace('upi://pay', 'https://x.invalid/pay')), pa = u.searchParams.get('pa'), pn = u.searchParams.get('pn'), am = u.searchParams.get('am');
      const text = 'Pay ' + (am ? 'Rs ' + am + ' ' : '') + 'to ' + pn + ' · UPI ID: ' + pa, blob = await qrBlob(t), file = new File([blob], 'upi-qr.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: 'Pay via UPI', text });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'upi-qr.png'; a.click(); setF('QR saved'); }
    } catch (e) { if (e && e.name !== 'AbortError') setF('Share failed'); }
  };
  return <div className="row nw"><img className="qrimg" alt="UPI QR code" src={src} />
    <button type="button" className="ghost" onClick={share}><Ic n={f ? 'check' : 'share'} s={18} />{f || 'Share QR'}</button></div>;
}

export function Timeline({ l, D, outP }) {
  const reps = D.reps.filter(r => r.loan_id === l.id && r.status === 'confirmed'), lastRep = reps.map(r => r.confirmed_at).sort().pop();
  if (['rejected', 'cancelled', 'expired'].includes(l.status))
    return <ol className="tl"><li className="done"><i><Ic n="check" s={14} /></i><div className="tb"><span>Requested</span><small>{fd(l.created_at)}</small></div></li>
      <li className="x"><i><Ic n="x" s={14} /></i><div className="tb"><span>{NM[l.status]}</span></div></li></ol>;
  const S = [['Requested', fd(l.created_at)], ['Approved', ''], ['Signed', fd(l.signed_at)], ['Paid out', fd(l.disbursed_at)], ['Repaid', lastRep ? fd(lastRep) : ''], ['Closed', fd(l.closed_at)]];
  const k = { pending_owner_approval: 1, queued: 1, awaiting_signature: 2, awaiting_payout: 3, active: 4, overdue: 4, defaulted: 4, closed: 6 }[l.status] ?? 1;
  if (k === 4 && reps.length) S[4][1] = fm(l.principal - outP(l)) + ' so far';
  return <ol className="tl" aria-label="Loan progress">{S.map(([t, s], i) =>
    <li key={t} className={i < k ? 'done' : i === k ? 'now' : ''} aria-current={i === k ? 'step' : undefined}>
      <i>{i < k ? <Ic n="check" s={14} /> : i + 1}</i><div className="tb"><span>{t}</span><small>{s}</small></div></li>)}</ol>;
}

export function Spark({ v }) {
  const w = 300, h = 60, mx = Math.max(...v), mn = Math.min(...v), sx = i => v.length < 2 ? w / 2 : i * w / (v.length - 1), sy = x => mx === mn ? h / 2 : h - 6 - (x - mn) * (h - 12) / (mx - mn);
  return <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="60" preserveAspectRatio="none" role="img" aria-label={`Limit grew from ${fm(v[0])} to ${fm(v[v.length - 1])}`}>
    <polyline fill="none" stroke="var(--gold)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={v.map((x, i) => sx(i) + ',' + sy(x)).join(' ')} /></svg>;
}

// Amount input in rupees (big centred ₹ field)
export function AmountField({ id, value, onChange, describedBy, invalid, placeholder = '0' }) {
  return <><div className="amt"><span>₹</span><input id={id} type="number" inputMode="decimal" placeholder={placeholder} min="0" value={value}
    aria-describedby={describedBy} aria-invalid={invalid ? 'true' : 'false'} onChange={e => onChange(e.target.value)} /></div><div className="amtline" /></>;
}

// 12-digit UTR field with counter and optional Paste button
export function UtrField({ id, value, onChange, label, paste, onPasteFail }) {
  const digits = value.replace(/\s+/g, '');
  const doPaste = async () => {
    try { onChange((await navigator.clipboard.readText()).replace(/\D/g, '').slice(0, 12)); } catch { onPasteFail && onPasteFail(); }
  };
  const field = <div className={'utrw' + (paste ? ' f1' : '')}><input id={id} className="mono" inputMode="numeric" maxLength={14} autoComplete="off" placeholder="12-digit UTR"
    value={value} onChange={e => onChange(e.target.value)} /><span className="cnt">{digits.length}/12</span></div>;
  return <><label className="f" htmlFor={id}>{label}</label>
    {paste ? <div className="row nw mt0">{field}<button type="button" className="ghost cp" onClick={doPaste}>Paste</button></div> : field}</>;
}
export const utrOk = v => /^\d{12}$/.test(v.replace(/\s+/g, ''));
