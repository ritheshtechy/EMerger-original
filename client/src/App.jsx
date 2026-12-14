// Decides which screen to show: sign-in, onboarding, or the member/owner app.
import { useEffect } from 'react';
import { useApp } from './store';
import { TopBar, Nav, Toast, OffBar, ConfirmSheet, NotifSheet, FeesSheet, PinLock } from './components/shell';
import { Login, Join, AddMobile, Skeleton } from './screens/Auth';
import Member from './screens/member/Member';
import Owner from './screens/owner/Owner';

export default function App() {
  const { phase, user, me, D, locked } = useApp();
  const authScreen = !me || !me.mobile;
  useEffect(() => {
    document.body.classList.toggle('auth', phase === 'ready' && authScreen);
    document.body.classList.toggle('owner', !!(me && me.role === 'owner'));
  });
  let view;
  if (phase !== 'ready') view = <Skeleton />;
  else if (!me) view = user ? <Join /> : <Login />;
  else if (!me.mobile) view = <AddMobile />;
  else view = locked ? null : !D ? <Skeleton /> : me.role === 'owner' ? <Owner /> : <Member />;
  return <>
    <a className="skip" href="#app">Skip to content</a>
    <TopBar />
    <OffBar />
    <main className="w"><div id="app">{view}</div></main>
    <Toast />
    <Nav />
    <div id="modals"><PinLock /><ConfirmSheet /><NotifSheet /><FeesSheet /></div>
  </>;
}
