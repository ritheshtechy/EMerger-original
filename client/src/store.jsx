// App-wide state: who is signed in, the data they may see (D), the current tab, toasts and sheets.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, listen, onSignedOut } from './lib/api';
import { hasPin } from './lib/pin';
import { mk } from './lib/format';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// Actions that change money or records are paused while offline.
const MONEY = new Set(['request_loan', 'cancel_loan', 'approve_loan', 'reject_loan', 'queue_move', 'mark_paid', 'submit_repayment', 'confirm_repayment', 'reject_repayment', 'owner_cash', 'set_limit', 'set_status', 'create_invite', 'daily_job', 'sign_loan', 'update_setting', 'join_app', 'claim_owner', 'set_my_mobile']);

export function AppProvider({ children }) {
  const [phase, setPhase] = useState('boot'); // boot | ready
  const [user, setUser] = useState(null);    // { email } once Google sign-in worked
  const [me, setMe] = useState(null);        // profile
  const [isOwnerMail, setIsOwnerMail] = useState(false);
  const [D, setD] = useState(null);
  const [tab, setTab] = useState(null);
  const [toast, setToast] = useState(null);  // { msg, kind: e|s|i, srv }
  const [busy, setBusy] = useState(false);
  const [cf, setCf] = useState(null);        // confirm sheet
  const [sheet, setSheet] = useState(null);  // 'notif' | 'fees'
  const [reader, setReader] = useState(null); // loan id being read for signing
  const [locked, setLocked] = useState(false);
  const [off, setOff] = useState(!navigator.onLine);
  const [backOn, setBackOn] = useState(false);
  const [upd, setUpd] = useState(false);
  const [ui, setUi] = useState({ lf: 'all', mf: 'all', hf: 'all', mq: '' }); // list filters
  const meRef = useRef(null); meRef.current = me;
  const blockReload = useRef(false);

  const say = useCallback((msg, kind = 'e', srv = false) => setToast(msg ? { msg, kind, srv, at: Date.now() } : null), []);
  useEffect(() => {
    if (!toast || busy) return;
    const t = setTimeout(() => setToast(x => (x === toast ? null : x)), toast.kind === 'e' ? 12000 : toast.kind === 's' ? 4000 : 7000);
    return () => clearTimeout(t);
  }, [toast, busy]);

  const load = useCallback(async () => {
    try {
      const d = await api.state();
      setD(d);
      const mm = d.pr.find(p => p.id === meRef.current?.id);
      if (mm) setMe(mm);
    } catch (e) {
      if (e.status === 401) { setMe(null); setUser(null); setD(null); }
    }
  }, []);

  const enter = useCallback(async () => {
    try {
      if (!(await api.hasSession())) { setUser(null); setMe(null); setD(null); setPhase('ready'); return; }
      const r = await api.me();
      setUser(r.user); setMe(r.profile); setIsOwnerMail(!!r.isOwnerEmail);
      if (r.profile) {
        setTab(t => t || (r.profile.role === 'owner' ? 'inbox' : 'home'));
        if (hasPin(r.profile.id)) setLocked(true);
        meRef.current = r.profile;
        await load();
      }
    } catch (e) { say(e.message); }
    setPhase('ready');
  }, [load, say]);

  // First load; show a Google sign-in error passed back in the URL.
  useEffect(() => {
    const q = new URLSearchParams(location.search), err = q.get('login_error');
    if (err) { say(err); history.replaceState(null, '', location.pathname); }
    enter();
  }, [enter, say]);

  useEffect(() => {
    let stop = () => {};
    onSignedOut(() => { setMe(null); setUser(null); setD(null); setTab(null); setLocked(false); setCf(null); }).then(s => { stop = s; }).catch(() => {});
    return () => stop();
  }, []);

  // Live updates + 30 s polling fallback
  useEffect(() => {
    if (!me?.id) return;
    let t, stop = () => {}, gone = false;
    listen(() => { clearTimeout(t); t = setTimeout(() => { if (!blockReload.current) load(); }, 400); })
      .then(s => { if (gone) s(); else stop = s; }).catch(() => {});
    const iv = setInterval(() => { if (!document.hidden && navigator.onLine && !blockReload.current) load(); }, 30000);
    return () => { gone = true; stop(); clearInterval(iv); clearTimeout(t); };
  }, [me?.id, load]);
  blockReload.current = busy;

  // Online / offline, privacy blur when hidden, new service worker version
  useEffect(() => {
    const on = () => { setOff(false); setBackOn(true); setTimeout(() => setBackOn(false), 3000); if (meRef.current) load(); };
    const offF = () => setOff(true);
    const vis = () => document.body.classList.toggle('hid', document.hidden && !!meRef.current);
    addEventListener('online', on); addEventListener('offline', offF); document.addEventListener('visibilitychange', vis);
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      const had = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('/sw.js').catch(() => {});
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) setUpd(true); });
    }
    return () => { removeEventListener('online', on); removeEventListener('offline', offF); document.removeEventListener('visibilitychange', vis); };
  }, [load]);

  // Run a server action with a toast. Returns true on success.
  const act = useCallback(async (name, args, ok, { reload = true } = {}) => {
    if (off && MONEY.has(name)) { say("You're offline. Money actions are paused until you reconnect.", 'i'); return false; }
    setBusy(true); setToast(null);
    try {
      const data = await api.rpc(name, args);
      if (reload) await load();
      if (ok) say(typeof ok === 'function' ? ok(data) : ok, 's');
      return data === undefined ? true : (data ?? true);
    } catch (e) {
      say(e.message, 'e', !!e.server);
      if (e.server && reload) load();
      return false;
    } finally { setBusy(false); }
  }, [off, load, say]);

  // Open a confirm sheet. builder() returns an error string, or { t, b, ok, no, bad, run }.
  const ask = useCallback(builder => {
    const r = typeof builder === 'function' ? builder() : builder;
    if (!r) return;
    if (typeof r === 'string') { say(r, 'e'); return; }
    setCf(r);
  }, [say]);

  const signOut = useCallback(async () => {
    setCf(null); setSheet(null); setReader(null);
    try { await api.logout(); } catch { /* ignore */ }
    setMe(null); setUser(null); setD(null); setTab(null); setLocked(false);
  }, []);

  const go = useCallback((t, extra) => { setTab(t); if (extra) setUi(u => ({ ...u, ...extra })); setSheet(null); window.scrollTo(0, 0); }, []);
  const H = useMemo(() => (D ? mk(D) : null), [D]);

  const v = { phase, user, me, isOwnerMail, D, H, tab, go, toast, say, busy, setBusy, cf, setCf, ask, sheet, setSheet, reader, setReader, locked, setLocked,
    off, backOn, upd, ui, setUi, act, load, enter, signOut };
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}
