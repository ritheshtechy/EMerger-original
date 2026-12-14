// PIN lock settings + sign out (used on member Profile and owner More)
import { useState } from 'react';
import { useApp } from '../store';
import { Ibb } from './ui';
import { hasPin, savePin, removePin } from '../lib/pin';

export default function Security() {
  const { me, ui, setUi, setLocked, say, signOut } = useApp();
  const [pin, setPin] = useState(''), [confirmRemove, setConfirmRemove] = useState(false);
  const has = hasPin(me.id), show = !!ui.showPin;
  const toggle = () => setUi(u => ({ ...u, showPin: !u.showPin }));
  const lockNow = () => { if (has) setLocked(true); else { setUi(u => ({ ...u, showPin: true })); say('Set a PIN below to use the lock.', 'i'); } };
  const save = async () => {
    if (!/^\d{6,8}$/.test(pin)) { say('PIN must be 6 to 8 digits.'); return; }
    await savePin(me.id, pin); setPin(''); setUi(u => ({ ...u, showPin: false })); say('PIN saved.', 's');
  };
  const off = () => {
    if (!confirmRemove) { setConfirmRemove(true); say('Press Remove PIN again to confirm.', 'i'); return; }
    setConfirmRemove(false); removePin(me.id); setUi(u => ({ ...u, showPin: false })); say('PIN removed.', 's');
  };
  return <>
    {show && <div className="card"><h2>PIN lock</h2>
      <p className="mu sm" style={{ margin: '6px 0 10px' }}>{has ? 'A PIN is set. The app locks after 5 minutes idle and on every launch.' : 'Choose 6 to 8 digits. The app locks after 5 minutes idle and on every launch.'} This is a convenience lock for this device. Use your phone's own screen lock too. 5 wrong tries sign you out.</p>
      <input id="pin" type="password" inputMode="numeric" maxLength={8} placeholder={has ? 'New PIN' : 'PIN'} autoComplete="off" value={pin} onChange={e => setPin(e.target.value)} aria-label="PIN" />
      <div className="row"><button onClick={save}>{has ? 'Change PIN' : 'Set PIN'}</button>{has && <button className="bad" onClick={off}>Remove PIN</button>}<button className="ghost" onClick={toggle}>Close</button></div></div>}
    <div className="card"><h3>Security</h3>
      <button className="lrow" onClick={toggle}><Ibb n="shield" c="in" /><span>{has ? 'Change or remove PIN lock' : 'Set a PIN lock'}</span></button>
      <button className="lrow" onClick={lockNow}><Ibb n="lock" c="gr" /><span>Lock app now</span></button>
      <button className="lrow bad" onClick={signOut}><Ibb n="out" c="bad" /><span>Sign out</span></button></div></>;
}
