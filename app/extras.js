// PDFs, PIN lock, settings screen and UPI QR codes
const Rs=p=>'Rs '+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const qr=t=>{try{const q=qrcode(0,'M');q.addData(t);q.make();return'<div><img alt="UPI QR" src="'+q.createDataURL(4,2)+'" style="background:#fff;padding:4px;border-radius:6px"><div class="row"><button type="button" class="g" data-share="'+esc(t)+'">Share QR</button></div></div>'}catch(e){return''}};
const cpBtn=(v,l)=>v?'<button type="button" class="g" data-copy="'+esc(v)+'">'+(l||'Copy UPI ID')+'</button>':'';
async function copyText(v){try{await navigator.clipboard.writeText(v);return true}catch(e){const x=document.createElement('textarea');x.value=v;x.style.cssText='position:fixed;opacity:0';document.body.appendChild(x);x.select();let ok=false;try{ok=document.execCommand('copy')}catch(_){}x.remove();return ok}}
const flash=(b,t)=>{const o=b.textContent;b.textContent=t;setTimeout(()=>{b.textContent=o},1600)};
const qrBlob=url=>new Promise(res=>{const q=qrcode(0,'M');q.addData(url);q.make();const n=q.getModuleCount(),k=10,m=4,sz=(n+2*m)*k,cv=document.createElement('canvas');cv.width=cv.height=sz;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,sz,sz);g.fillStyle='#000';for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))g.fillRect((c+m)*k,(r+m)*k,k,k);cv.toBlob(res,'image/png')});
// Copy and Share buttons carry no data-a, so they never redraw the page (typed UTRs are kept)
document.addEventListener('click',async e=>{
 const c=e.target.closest('[data-copy]');if(c){e.preventDefault();flash(c,await copyText(c.dataset.copy)?'Copied ✓':'Copy failed');return}
 const s=e.target.closest('[data-share]');if(!s)return;e.preventDefault();
 try{const u=new URL(s.dataset.share.replace('upi://pay','https://x.invalid/pay')),pa=u.searchParams.get('pa'),pn=u.searchParams.get('pn'),am=u.searchParams.get('am');
  const text='Pay '+(am?'Rs '+am+' ':'')+'to '+pn+' · UPI ID: '+pa,blob=await qrBlob(s.dataset.share),f=new File([blob],'upi-qr.png',{type:'image/png'});
  if(navigator.canShare&&navigator.canShare({files:[f]}))await navigator.share({files:[f],title:'Pay via UPI',text});
  else{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='upi-qr.png';a.click();flash(s,'QR saved ✓')}}
 catch(err){if(err&&err.name!=='AbortError')flash(s,'Share failed')}});
function payBox(){const o=D.owner||{};if(!o.upi_id)return'';const u=upi(o.upi_id,o.name||'Owner',0);return'<p>Pay to <b>'+esc(o.upi_id)+'</b> · <a href="'+u+'">open UPI app</a> '+cpBtn(o.upi_id)+'</p>'+qr(u)}
function rcpts(mid){const rs=D.reps.filter(r=>r.member_id===mid&&r.status==='confirmed');
 return'<div class="card"><h2>Receipts and statement</h2>'+rs.map(r=>'<div>Repayment #'+r.id+' · '+fm(r.total_paid)+' · <a href="#" data-pdf="receipt" data-id="'+r.id+'">Receipt PDF</a></div>').join('')+'<div class="row"><button class="g" data-pdf="statement" data-id="'+mid+'">Download statement</button></div></div>'}

// ---- Loan agreement: one text is used for the in-app reader, the saved signature record and the PDF
function agrText(l,m){const S=D.set,o=D.owner||{};
 return['## Parties','Lender: '+(o.name||'Lender')+' (UPI '+(o.upi_id||'')+')','Borrower: '+m.full_name+' ('+(m.email||'')+', mobile '+(m.mobile||'')+', UPI '+m.upi_id+')',
 '## Loan terms','Principal (the amount you must repay): '+Rs(l.principal),'Processing fee ('+S.fee_rate_bps/100+'% of principal): '+Rs(l.disbursal_fee)+', deducted from the amount paid out','Amount you will receive: '+Rs(l.principal-l.disbursal_fee),'Term: '+S.term_days+' days from payout. The due date is set when the lender pays out.','Interest: none.',
 '## Repayment','You may repay in parts or in full on or before the due date. There is no fee on repayment; the only fee is the processing fee above. Payment is made by UPI to the lender and counts only after the lender confirms it against the UTR.',
 '## Late payment','If principal remains after the due date plus a grace period of '+S.grace_days+' days, a late fee of '+S.late_fee_rate_bps_per_day/100+'% of the outstanding principal is charged per day for up to '+S.late_fee_max_days+' days. Accrued late fees are payable together with each repayment. After that period the loan is marked defaulted and your account is suspended.',
 '## Credit limit','Your limit is currently '+Rs(m.current_limit||0)+'. It may be increased after an on-time full repayment, up to the pool ceiling, and may be changed or withdrawn by the lender.',
 '## Electronic acceptance','By clicking "I agree, e-sign" you confirm that you have read this whole agreement, that you understand it, and that you accept it. Your acceptance is recorded with your account, the date and time, and a fingerprint of this exact text. This is a template and not legal advice.'].reduce((a,x)=>a+(x.startsWith('## ')?(a?'\n\n':'')+x:'\n'+x),'')}
const agrHtml=t=>t.split('\n\n').map(b=>{const ln=b.split('\n');return'<h3>'+esc(ln[0].replace(/^## /,''))+'</h3>'+ln.slice(1).map(x=>'<p style="margin:4px 0">'+esc(x)+'</p>').join('')}).join('');
const sha256hex=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
let rd=null,agrRead=false;
function signBox(l){
 if(rd!==l.id)return'<p class="mu">Your loan is approved. Read the full agreement here in the app, then e-sign it. You cannot sign without reading to the end.</p><div class="row"><button data-a="readopen" data-id="'+l.id+'">Read and sign agreement</button></div>';
 return'<h3>Loan agreement</h3><div id="agr" style="max-height:55vh;overflow:auto;border:1px solid var(--ln);border-radius:8px;padding:10px;background:var(--bg)">'+agrHtml(agrText(l,U(l.member_id)))+'<p class="mu" style="text-align:center">— End of agreement —</p></div><p class="mu" id="agrhint">'+(agrRead?'You have reached the end. You can now e-sign.':'Scroll to the very end of the agreement to enable e-signing.')+'</p><div class="row"><button id="signb" data-a="sign_loan" data-id="'+l.id+'"'+(agrRead?'':' disabled')+'>I agree, e-sign</button><button class="g" data-a="readclose">Close</button></div>'}
function agrCheck(){const e=$('agr');if(!e)return;if(e.scrollTop+e.clientHeight>=e.scrollHeight-6||e.scrollHeight<=e.clientHeight+4)agrRead=true;
 if(agrRead){const b=$('signb'),h=$('agrhint');if(b)b.disabled=false;if(h)h.textContent='You have reached the end. You can now e-sign.'}}
document.addEventListener('scroll',e=>{if(e.target&&e.target.id==='agr')agrCheck()},true);

function makePdf(kind,id){
 try{
 const {jsPDF}=window.jspdf,d=new jsPDF({unit:'pt',format:'a4'}),S=D.set,o=D.owner||{};let y=56;
 const pg=()=>{if(y>790){d.addPage();y=50}};
 const H=t=>{d.setFont('helvetica','bold');d.setFontSize(15);d.text(t,40,y);y+=24};
 const B=t=>{pg();d.setFont('helvetica','bold');d.setFontSize(10.5);y+=6;d.text(t,40,y);y+=15};
 const T=t=>{d.setFont('helvetica','normal');d.setFontSize(10);d.splitTextToSize(t,515).forEach(x=>{pg();d.text(x,40,y);y+=13.5})};
 const KV=(a,b)=>{pg();d.setFont('helvetica','bold');d.setFontSize(10);d.text(a,40,y);d.setFont('helvetica','normal');d.text(String(b),230,y);y+=14};
 const ROW=(c,bold)=>{pg();d.setFont('helvetica',bold?'bold':'normal');d.setFontSize(9);[40,95,215,320,420].forEach((x,i)=>c[i]!=null&&d.text(String(c[i]),x,y));y+=13};
 const stamp='Generated '+new Date().toLocaleString()+' by the Emerger Loan app.';
 let name;
 if(kind==='agreement'){
  const l=D.loans.find(x=>x.id==id),m=U(l.member_id),tx=l.agreement_text||agrText(l,m);name='Loan-Agreement-'+l.id;
  H('Loan Agreement - Loan #'+l.id);T(stamp);
  tx.split('\n\n').forEach(blk=>{const ln=blk.split('\n');B(ln[0].replace(/^## /,''));ln.slice(1).forEach(x=>T(x))});
  B('Signature');T(l.signed_at?'Accepted electronically by '+(l.signed_name||m.full_name)+' on '+new Date(l.signed_at).toLocaleString()+' (account '+(m.email||'')+').'+(l.agreement_hash?' Agreement fingerprint (SHA-256): '+l.agreement_hash:''):'DRAFT. Not yet signed by the borrower.');
 }else if(kind==='receipt'){
  const r=D.reps.find(x=>x.id==id),l=D.loans.find(x=>x.id===r.loan_id),m=U(r.member_id);name='Receipt-'+r.id;
  const left=l.principal-D.reps.filter(x=>x.loan_id===l.id&&x.status==='confirmed'&&x.id<=r.id).reduce((s,x)=>s+x.principal_paid,0);
  H('Repayment Receipt #'+r.id);T(stamp);B('Details');KV('Borrower',m.full_name);KV('Loan','#'+l.id+' (principal '+Rs(l.principal)+')');
  KV('Confirmed on',r.confirmed_at?new Date(r.confirmed_at).toLocaleString():'');KV('UTR',r.utr||'');KV('Principal paid',Rs(r.principal_paid));KV('Late fees paid',Rs(r.late_fee_paid));KV('Total received',Rs(r.total_paid));KV('Principal outstanding after this',Rs(left));
  T('Received with thanks by '+(o.name||'the lender')+'.');
 }else{
  const m=U(id);name='Statement-'+m.full_name.replace(/\W+/g,'_');const ls=D.loans.filter(x=>x.member_id===id),rs=D.reps.filter(x=>x.member_id===id&&x.status==='confirmed');
  H('Account Statement - '+m.full_name);T(stamp);KV('Current limit',Rs(m.current_limit||0));KV('Account status',m.status);
  B('Loans');ROW(['#','Principal','Status','Due','Closed on time'],1);ls.forEach(l=>ROW([l.id,Rs(l.principal),NM[l.status],l.due_date||'',l.status==='closed'?(l.closed_on_time?'Yes':'No'):'']));
  B('Confirmed repayments');ROW(['#','Principal','Late fees','Total'],1);rs.forEach(r=>ROW([r.id,Rs(r.principal_paid),Rs(r.late_fee_paid),Rs(r.total_paid)]));
  B('Totals');KV('Processing fees paid',Rs(ls.filter(l=>l.disbursed_at).reduce((s,l)=>s+l.disbursal_fee,0)));KV('Late fees paid',Rs(rs.reduce((s,r)=>s+r.late_fee_paid,0)));KV('Outstanding principal',Rs(ls.filter(l=>OPEN.includes(l.status)).reduce((s,l)=>s+outP(l),0)));
 }
 d.save(name+'.pdf');
 }catch(e){msg='Could not create PDF: '+e.message;draw()}}

const SETS=[['fee_rate_bps','Processing fee (% of principal, deducted at payout)',100],['late_fee_rate_bps_per_day','Late fee (% per day)',100],['auto_approve_pct','Auto-approve up to (% of limit)',1],['term_days','Loan term (days)',1],['grace_days','Grace period (days)',1],['late_fee_max_days','Late-fee days before default',1],['queue_expiry_days','Queue expiry (days)',1],['start_limit','Starting limit (₹)',100],['limit_step','Limit increase step (₹)',100],['min_loan','Minimum loan (₹)',100]];
const settingsView=()=>'<div class="card"><h2>Settings</h2><p class="mu">Changes apply to new loans and future fees. Fees already on a loan stay as agreed.</p>'+SETS.map(([k,l,dv])=>'<div class="row"><span style="min-width:240px">'+l+'</span><input id="s_'+k+'" type="number" step="any" value="'+D.set[k]/dv+'"><button class="g" data-a="update_setting" data-k="'+k+'" data-div="'+dv+'">Save</button></div>').join('')+'</div>';

// PIN lock (local to this device; the real security is still the email login + database rules)
let locked=false,showPin=false,fails=0,idleT;
const pk=()=>'emerger-pin:'+(me&&me.id),hasPin=()=>{try{return !!localStorage.getItem(pk())}catch(e){return false}};
const b64=u=>btoa(String.fromCharCode(...u)),unb=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const PIN_IT=600000;
async function hp(pin,salt,it){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);return b64(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:unb(salt),iterations:it||150000,hash:'SHA-256'},k,256)))}
async function checkPin(pin){const v=JSON.parse(localStorage.getItem(pk())||'null');return !!v&&await hp(pin,v.s,v.i)===v.h}
const bump=()=>{clearTimeout(idleT);if(me&&hasPin()&&!locked)idleT=setTimeout(()=>{locked=true;draw()},300000)};
['click','keydown','mousemove','touchstart'].forEach(e=>document.addEventListener(e,bump,{passive:true}));
const lockView=()=>'<div class="card"><h2>Locked</h2><p class="mu">Enter your PIN to continue.</p><div class="row"><input id="pin" type="password" inputmode="numeric" maxlength="8" placeholder="PIN" autofocus><button data-a="unlock">Unlock</button><button class="g" data-a="logout">Log out</button></div></div>';
const pinCard=()=>'<div class="card"><h2>PIN lock</h2><p class="mu">'+(hasPin()?'A PIN is set. The app locks after 5 minutes idle and on every launch.':'Set a 6 to 8 digit PIN. The app will lock after 5 minutes idle and on every launch.')+' It is a convenience lock for this device only, not strong protection: anyone with access to this browser profile can bypass it. 5 wrong tries log you out.</p><div class="row"><input id="pin" type="password" inputmode="numeric" maxlength="8" placeholder="'+(hasPin()?'New PIN':'PIN')+'"><button data-a="pinsave">'+(hasPin()?'Change PIN':'Set PIN')+'</button>'+(hasPin()?'<button class="r" data-a="pinoff">Remove PIN</button>':'')+'<button class="g" data-a="pinui">Close</button></div></div>';
window.ACT2={
 readopen(d){rd=+d.id;agrRead=false},readclose(){rd=null;agrRead=false},
 async sign_loan(d){if(!agrRead){msg='Read the whole agreement to the end first.';return}
  const l=D.loans.find(x=>x.id===+d.id),txt=agrText(l,U(l.member_id)),h=await sha256hex(txt);
  const {error}=await sb.rpc('sign_loan',{lid:l.id,txt,h});
  if(error){msg=error.message;return}
  msg='Signed. The owner will send the payout.';rd=null;agrRead=false;await load()},
 pinui(){showPin=!showPin},
 async pinsave(){const p=$('pin').value;if(!/^\d{6,8}$/.test(p)){msg='PIN must be 6 to 8 digits.';return}
  const s=b64(crypto.getRandomValues(new Uint8Array(16)));localStorage.setItem(pk(),JSON.stringify({s,i:PIN_IT,h:await hp(p,s,PIN_IT)}));msg='PIN saved.';showPin=false;bump()},
 async pinoff(){if(!confirmRemove){confirmRemove=true;msg='Press Remove PIN again to confirm.';return}confirmRemove=false;localStorage.removeItem(pk());showPin=false;msg='PIN removed.'},
 async unlock(){if(await checkPin($('pin').value)){locked=false;fails=0;msg='';bump()}else{fails++;msg='Wrong PIN ('+fails+'/5).';if(fails>=5){fails=0;locked=false;await pushUnsubscribe();await sb.auth.signOut()}}}};
let confirmRemove=false;

// UPI hand-off: opens the user's UPI app with payee and exact amount filled in
let payStep=null;
const appLinks=u=>'<p class="mu">Or open directly: <a href="'+u.replace('upi://pay','tez://upi/pay')+'">Google Pay</a> · <a href="'+u.replace('upi://pay','phonepe://pay')+'">PhonePe</a> · <a href="'+u.replace('upi://pay','paytmmp://pay')+'">Paytm</a></p>';
function repayBox(l,oP){const o=D.owner||{};
 if(!payStep||payStep.loan!==l.id)return'<h3>Repay</h3><div class="row"><input id="ra" type="number" value="'+oP/100+'"><button data-a="payupi" data-id="'+l.id+'">Continue to UPI</button></div><div id="pr" class="mu"></div>'+(o.upi_id?'<p class="mu">You will pay '+esc(o.name||'the owner')+' ('+esc(o.upi_id)+') '+cpBtn(o.upi_id)+'</p>':'');
 return'<h3>Pay '+fm(payStep.total)+' to '+esc(o.name||'the owner')+'</h3><div class="row"><a class="btn" href="'+payStep.url+'">Open my UPI app</a>'+cpBtn(o.upi_id)+cpBtn((payStep.total/100).toFixed(2),'Copy amount')+'</div>'+appLinks(payStep.url)+qr(payStep.url)+'<p class="mu">If your bank blocks the payment, use Copy UPI ID and Copy amount, or Share QR to your payment app, and pay from there. On a computer, scan the QR with your phone. After paying, copy the UTR / reference from your UPI app and enter it here.</p><div class="row"><input id="utr" placeholder="UTR / reference"><button data-a="submit_repayment" data-id="'+l.id+'">I have paid, submit</button><button class="g" data-a="payback">Back</button></div>'}
Object.assign(window.ACT2,{
 async exportcsv(){let out='';const safe=v=>{v=String(v??'');return '"'+((/^[=+\-@\t\r]/.test(v)?"'":'')+v).replace(/"/g,'""')+'"'};
  for(const t of ['loans','repayments','late_fees','ledger_entries','limit_history','audit_log','profiles']){
   const {data}=await sb.from(t).select('*').range(0,9999);if(!data||!data.length)continue;const c=Object.keys(data[0]);
   out+='# '+t+'\n'+c.join(',')+'\n'+data.map(r=>c.map(k=>safe(r[k])).join(',')).join('\n')+'\n\n'}
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([out],{type:'text/csv'}));a.download='emerger-backup-'+ist()+'.csv';a.click();msg='Backup downloaded. Keep it somewhere safe and private.'},
 payupi(d){const l=D.loans.find(x=>x.id===+d.id),a=P('ra'),o=D.owner||{};
  if(!o.upi_id){msg='Owner UPI ID not found.';return}
  if(a<=0||a>outP(l)){msg='Enter a principal between ₹0.01 and '+fm(outP(l));return}
  const total=a+lfDue(l),url=upi(o.upi_id,o.name||'Owner',total,'Emerger repay loan #'+l.id);
  payStep={loan:l.id,amt:a,total,url};msg='Finish the payment in your UPI app, then come back and enter the UTR.';location.href=url},
 payback(){payStep=null;msg=''}});
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js').catch(()=>{});


// ---- Notifications: bell, notification center, per-category switches, in-app pop-ups and device alerts
const NCAT={loan:['Loan updates','Ready to sign, queued, rejected, payout sent, loan closed'],repayment:['Repayment updates','Repayment confirmed or rejected'],reminder:['Reminders','Loan due soon or today, loan waiting for your signature'],account:['Account and limit','Limit changes, account suspended or reinstated'],action:['Owner tasks','Approvals, payouts and repayments waiting for you, new members, daily summary']};
const NLBL={loan:'Loan',repayment:'Repayment',reminder:'Reminder',alert:'Alert',account:'Account',action:'To do',general:'Info'};
let showNt=false,ntAll=false;
const DEV_KEY='emerger-dev-notif',TOAST_KEY='emerger-toast-off';
const devKey=()=>DEV_KEY+':'+(me&&me.id);
const nOn=k=>!(me&&me.notif_prefs&&me.notif_prefs[k]===false);
const devOn=()=>{try{return localStorage.getItem(devKey())==='1'&&'Notification' in window&&Notification.permission==='granted'}catch(e){return false}};
const toastOn=()=>{try{return localStorage.getItem(TOAST_KEY)!=='1'}catch(e){return true}};
const unreadN=()=>D&&D.nt?D.nt.filter(n=>!n.read_at).length:0;
function ntBadge(){const b=$('bell'),c=$('bn');if(!b)return;const u=me&&me.mobile&&D?unreadN():0;
 b.style.display=me&&me.mobile&&!locked?'':'none';c.textContent=u?(u>99?'99+':u):'';b.setAttribute('aria-label','Notifications'+(u?', '+u+' unread':''));
 document.title=(u?'('+u+') ':'')+'Emerger Loan';try{if(u){navigator.setAppBadge&&navigator.setAppBadge(u)}else{navigator.clearAppBadge&&navigator.clearAppBadge()}}catch(e){}}
const ntTime=s=>new Date(s).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
function ntPanel(){const L=D&&D.nt||[],shown=ntAll?L:L.slice(0,12),u=unreadN();
 const rows=shown.map(n=>'<div class="row" style="align-items:flex-start;flex-wrap:nowrap;border-bottom:1px solid var(--ln);padding:6px 0;margin:0"><span aria-hidden="true" style="flex:none;width:8px;height:8px;border-radius:50%;margin-top:8px;background:'+(n.read_at?'transparent':'var(--ac)')+'"></span><div style="flex:1;min-width:0"><b>'+esc(n.title)+'</b> <span class="tag'+(n.category==='alert'?' r':'')+'">'+esc(NLBL[n.category]||'Info')+'</span><div>'+esc(n.body)+'</div><span class="mu">'+ntTime(n.created_at)+'</span></div>'+(n.read_at?'':'<button type="button" class="g" data-a="nread" data-id="'+n.id+'">Mark read</button>')+'</div>').join('')||'<p class="mu">No notifications yet.</p>';
 const sup='Notification' in window,perm=sup?Notification.permission:'unsupported';
 const devTxt=devOn()?(pushOK()?'On for this device, including when the app is closed':'On while the app is open (closed-app alerts are not set up yet)'):perm==='denied'?'Blocked in your browser or phone settings':sup?'Off':'Not supported by this browser';
 const sw=(on,a,k)=>'<button type="button" class="'+(on?'':'g')+'" data-a="'+a+'"'+(k?' data-k="'+k+'"':'')+' aria-pressed="'+on+'">'+(on?'On':'Off')+'</button>';
 const keys=me.role==='owner'?['action']:['loan','repayment','reminder','account'];
 const cats=keys.map(k=>'<div class="row"><span style="flex:1;min-width:200px"><b>'+NCAT[k][0]+'</b><br><span class="mu">'+NCAT[k][1]+'</span></span>'+sw(nOn(k),'nprefs',k)+'</div>').join('');
 return'<div class="card" id="ntp"><div class="row"><h2 style="margin:0">Notifications'+(u?' <span class="tag">'+u+' new</span>':'')+'</h2><span class="sp"></span>'+(u?'<button type="button" class="g" data-a="nreadall">Mark all read</button>':'')+'<button type="button" class="g" data-a="notifui">Close</button></div>'+rows+(!ntAll&&L.length>12?'<div class="row"><button type="button" class="g" data-a="nmore">Show older</button></div>':'')+
 '<h3>Notification settings</h3><div class="row"><span style="flex:1;min-width:200px"><b>Device alerts</b><br><span class="mu">'+devTxt+'. Shows a phone or computer notification when something new arrives, even if the app is closed. On iPhone, add the app to your Home Screen first.</span></span>'+sw(devOn(),'ndevice')+'</div>'+
 '<div class="row"><span style="flex:1;min-width:200px"><b>Pop-ups inside the app</b><br><span class="mu">A short banner when something new arrives while you are using the app.</span></span>'+sw(toastOn(),'ntoast')+'</div>'+cats+
 '<p class="mu">Overdue, late-fee and default alerts are always on.'+(pushOK()?'':' Closed-app alerts are not set up on this site yet.')+'</p><div class="row"><button type="button" class="g" data-a="ntest">Send a test alert</button></div></div>'}
// ---- Web push (alerts when the app is closed). Needs CFG.vapid and the send-push Edge Function.
const pushOK=()=>!!(window.CFG&&CFG.vapid)&&'serviceWorker' in navigator&&'PushManager' in window;
const b64u=s=>{const r=atob((s+'='.repeat((4-s.length%4)%4)).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(r,c=>c.charCodeAt(0))};
async function pushSubscribe(){const reg=await navigator.serviceWorker.ready;let sub=await reg.pushManager.getSubscription();
 if(!sub){try{sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64u(CFG.vapid)})}
  catch(e){if(e&&e.name==='InvalidStateError'){const old=await reg.pushManager.getSubscription();if(old)await old.unsubscribe();sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64u(CFG.vapid)})}else throw e}}
 const j=sub.toJSON(),{error}=await sb.rpc('save_push_sub',{ep:j.endpoint,p:j.keys.p256dh,a:j.keys.auth,ua:navigator.userAgent.slice(0,200)});
 if(error)throw new Error(error.message);return sub}
async function pushUnsubscribe(){try{if(!('serviceWorker' in navigator))return;const reg=await navigator.serviceWorker.ready,sub=await reg.pushManager.getSubscription();
 if(sub){await sb.rpc('delete_push_sub',{ep:sub.endpoint});await sub.unsubscribe()}}catch(e){}}
async function devNotify(n){const o={body:n.body,icon:'icon-192.png',badge:'icon-192.png',tag:'emerger-'+n.id};
 try{const r=await navigator.serviceWorker.ready;await r.showNotification(n.title,o)}catch(e){try{new Notification(n.title,o)}catch(_){}}}
function ntToast(n){let e=$('ntoast');
 if(!e){e=document.createElement('div');e.id='ntoast';e.setAttribute('role','status');
  e.style.cssText='position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom,0px));width:min(92vw,420px);background:var(--s);color:var(--ink);border:1px solid var(--ac);border-left-width:5px;border-radius:10px;padding:10px 14px;box-shadow:0 6px 24px rgba(0,0,0,.25);z-index:50;cursor:pointer';
  document.body.appendChild(e);e.addEventListener('click',()=>{e.remove();showNt=true;draw()})}
 e.innerHTML='<b>'+esc(n.title)+'</b><div>'+esc(n.body)+'</div>';clearTimeout(e._t);e._t=setTimeout(()=>e.remove(),6000)}
function ntShow(n,force){const hid=document.hidden;if((hid||force)&&devOn())devNotify(n);if(!hid&&toastOn())ntToast(n)}
// Called after every data load: alert for notifications that arrived since the last one seen on this device.
function ntCheck(){if(!me||!D)return;if(!window.__ps&&devOn()&&pushOK()){window.__ps=1;pushSubscribe().catch(()=>{})}const k='emerger-nt-seen:'+me.id;let raw=null;try{raw=localStorage.getItem(k)}catch(e){}
 const max=D.nt.reduce((m,n)=>Math.max(m,n.id),0);
 if(raw===null){try{localStorage.setItem(k,max)}catch(e){}return}
 const seen=+raw;if(max<=seen)return;try{localStorage.setItem(k,max)}catch(e){}
 D.nt.filter(n=>n.id>seen&&!n.read_at).sort((a,b)=>a.id-b.id).slice(-3).forEach(n=>ntShow(n))}
Object.assign(window.ACT2,{
 notifui(){showNt=!showNt;ntAll=false},nmore(){ntAll=true},
 async nread(d){const {error}=await sb.rpc('mark_notifications_read',{ids:[+d.id]});if(error)msg=error.message;else await load()},
 async nreadall(){const {error}=await sb.rpc('mark_notifications_read',{});if(error)msg=error.message;else await load()},
 async nprefs(d){const cur={...(me.notif_prefs||{})};cur[d.k]=cur[d.k]===false;const {error}=await sb.rpc('set_notif_prefs',{p:cur});if(error){msg=error.message;return}me.notif_prefs=cur},
 async ndevice(){if(devOn()){try{localStorage.setItem(devKey(),'0')}catch(e){}await pushUnsubscribe();msg='Device alerts turned off.';return}
  if(!('Notification' in window)){msg='This browser does not support device notifications.';return}
  let p=Notification.permission;if(p==='default')p=await Notification.requestPermission();
  if(p==='granted'){try{localStorage.setItem(devKey(),'1')}catch(e){}
   if(pushOK()){try{await pushSubscribe();msg='Device alerts turned on. You will get them even when the app is closed.'}catch(e){msg='Alerts are on while the app is open, but closed-app alerts could not be set up: '+e.message}}
   else msg='Device alerts turned on while the app is open. Closed-app alerts are not set up on this site yet.';
   devNotify({id:'on',title:'Emerger Loan',body:'Device alerts are on.'})}
  else msg='Notifications are blocked. Allow them for this site in your browser or phone settings, then try again.'},
 ntoast(){try{localStorage.setItem(TOAST_KEY,toastOn()?'1':'0')}catch(e){}},
 ntest(){ntShow({id:'t'+Date.now(),title:'Test alert',body:'This is how alerts look on this device.'},true)}});
