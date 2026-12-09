// PDFs, PIN lock, agreement reader, merchant QR scanner, settings and UPI helpers
const Rs=p=>'Rs '+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const qr=t=>{try{const q=qrcode(0,'M');q.addData(t);q.make();return'<div class="row"><img alt="UPI QR" src="'+q.createDataURL(4,2)+'" style="background:#fff;padding:4px;border-radius:8px"><button type="button" class="g" data-share="'+esc(t)+'">Share QR</button></div>'}catch(e){return''}};
const cpBtn=(v,l)=>v?'<button type="button" class="g cp" data-copy="'+esc(v)+'">'+(l||'Copy UPI ID')+'</button>':'';
async function copyText(v){try{await navigator.clipboard.writeText(v);return true}catch(e){const x=document.createElement('textarea');x.value=v;x.style.cssText='position:fixed;opacity:0';document.body.appendChild(x);x.select();let ok=false;try{ok=document.execCommand('copy')}catch(_){}x.remove();return ok}}
const flash=(b,t)=>{const o=b.textContent;b.textContent=t;setTimeout(()=>{b.textContent=o},1600)};
const qrBlob=url=>new Promise(res=>{const q=qrcode(0,'M');q.addData(url);q.make();const n=q.getModuleCount(),k=10,m=4,sz=(n+2*m)*k,cv=document.createElement('canvas');cv.width=cv.height=sz;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,sz,sz);g.fillStyle='#000';for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))g.fillRect((c+m)*k,(r+m)*k,k,k);cv.toBlob(res,'image/png')});
// Copy and Share buttons carry no data-a, so they never redraw the page (typed UTRs are kept)
document.addEventListener('click',async e=>{
 const c=e.target.closest('[data-copy]');if(c){e.preventDefault();flash(c,await copyText(c.dataset.copy)?'Copied ✓':'Copy failed');return}
 const st=e.target.closest('[data-shtxt]');if(st){e.preventDefault();try{if(navigator.share)await navigator.share({text:st.dataset.shtxt});else flash(st,await copyText(st.dataset.shtxt)?'Copied ✓':'Copy failed')}catch(err){}return}
 const s=e.target.closest('[data-share]');if(!s)return;e.preventDefault();
 try{const u=new URL(s.dataset.share.replace('upi://pay','https://x.invalid/pay')),pa=u.searchParams.get('pa'),pn=u.searchParams.get('pn'),am=u.searchParams.get('am');
  const text='Pay '+(am?'Rs '+am+' ':'')+'to '+pn+' · UPI ID: '+pa,blob=await qrBlob(s.dataset.share),f=new File([blob],'upi-qr.png',{type:'image/png'});
  if(navigator.canShare&&navigator.canShare({files:[f]}))await navigator.share({files:[f],title:'Pay via UPI',text});
  else{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='upi-qr.png';a.click();flash(s,'QR saved ✓')}}
 catch(err){if(err&&err.name!=='AbortError')flash(s,'Share failed')}});

// ---- Loan agreement: one text is used for the in-app reader, the saved signature record and the PDF
function agrText(l,m){const S=D.set,o=D.owner||{},mq=l.loan_type==='merchant_qr',bill=l.principal-l.disbursal_fee;
 return['## Parties','Lender: '+(o.name||'Lender')+' (UPI '+(o.upi_id||'')+')','Borrower: '+m.full_name+' ('+(m.email||'')+', mobile '+(m.mobile||'')+', UPI '+m.upi_id+')',
 '## Loan terms',...(mq?['Merchant payment: the lender pays '+l.merchant_name+' (UPI '+l.merchant_upi+') on your behalf.','Amount paid to the merchant: '+Rs(bill),'Processing fee ('+S.fee_rate_bps/100+'% of that amount): '+Rs(l.disbursal_fee)+', added to what you owe','Total you must repay (principal): '+Rs(l.principal)]:['Principal (the amount you must repay): '+Rs(l.principal),'Processing fee ('+S.fee_rate_bps/100+'% of principal): '+Rs(l.disbursal_fee)+', deducted from the amount paid out','Amount you will receive: '+Rs(l.principal-l.disbursal_fee)]),'Term: '+S.term_days+' days from payout. The due date is set when the lender pays out.','Interest: none.',
 '## Repayment','You may repay in parts or in full on or before the due date. There is no fee on repayment; the only fee is the processing fee above. Payment is made by UPI to the lender and counts only after the lender confirms it against the UTR.',
 '## Late payment','If principal remains after the due date plus a grace period of '+S.grace_days+' days, a late fee of '+S.late_fee_rate_bps_per_day/100+'% of the outstanding principal is charged per day for up to '+S.late_fee_max_days+' days. Accrued late fees are payable together with each repayment. After that period the loan is marked defaulted and your account is suspended.',
 '## Credit limit','Your limit is currently '+Rs(m.current_limit||0)+'. It may be increased after an on-time full repayment, up to the pool ceiling, and may be changed or withdrawn by the lender.',
 '## Electronic acceptance','By clicking "I agree, e-sign" you confirm that you have read this whole agreement, that you understand it, and that you accept it. Your acceptance is recorded with your account, the date and time, and a fingerprint of this exact text. This is a template and not legal advice.'].reduce((a,x)=>a+(x.startsWith('## ')?(a?'\n\n':'')+x:'\n'+x),'')}
const agrHtml=t=>t.split('\n\n').map(b=>{const ln=b.split('\n');return'<h3>'+esc(ln[0].replace(/^## /,''))+'</h3>'+ln.slice(1).map(x=>'<p>'+esc(x)+'</p>').join('')}).join('');
const sha256hex=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
let rd=null,agrRead=false,mLoan=null;
function signBox(l){return'<p class="mu">Your loan is approved. Read the full agreement here in the app, then e-sign it. You cannot sign without reading to the end.</p><button class="ok blk" data-a="readopen" data-id="'+l.id+'">Read and sign agreement</button>'}
function agrModal(){let txt;if(rd==='m')txt=agrText(mLoan,me);else{const l=D.loans.find(x=>x.id===rd);if(!l)return'';txt=agrText(l,U(l.member_id))}
 return'<div class="md" id="modal-agreement" role="dialog" aria-modal="true" aria-label="Loan agreement"><div class="box"><h2>Loan agreement</h2><div id="agr" tabindex="0">'+agrHtml(txt)+'<p class="mu center">— End of agreement —</p></div><div class="stick"><p class="mu sm" id="agrhint">'+(agrRead?'You have reached the end. You can now e-sign.':'Scroll to the bottom to enable signing')+'</p><div class="row"><button class="g" data-a="readclose">Close</button><button class="ok" style="flex:1" id="signb" data-a="'+(rd==='m'?'merch_sign':'sign_loan')+'"'+(rd==='m'?'':' data-id="'+rd+'"')+(agrRead?'':' disabled')+'>I Agree, E-Sign</button></div></div></div></div>'}
function agrCheck(){const e=$('agr');if(!e)return;if(e.scrollTop+e.clientHeight>=e.scrollHeight-8||e.scrollHeight<=e.clientHeight+4)agrRead=true;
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
 }else if(kind==='ledger'){
  name='Ledger-'+ist();H('Ledger');T(stamp);T('Insert-only record of pool and revenue movements (most recent first).');
  ROW(['Date','Account','Type','Amount','Loan'],1);(D.ledAll||D.led||[]).forEach(x=>ROW([new Date(x.created_at).toLocaleDateString(),x.account,x.entry_type,(x.amount<0?'-':'')+Rs(Math.abs(x.amount)),x.loan_id?'#'+x.loan_id:'']));
 }else{
  const m=U(id);name='Statement-'+m.full_name.replace(/\W+/g,'_');const ls=D.loans.filter(x=>x.member_id===id),rs=D.reps.filter(x=>x.member_id===id&&x.status==='confirmed');
  H('Account Statement - '+m.full_name);T(stamp);KV('Current limit',Rs(m.current_limit||0));KV('Account status',m.status);
  B('Loans');ROW(['#','Principal','Status','Due','Closed on time'],1);ls.forEach(l=>ROW([l.id,Rs(l.principal),NM[l.status],l.due_date||'',l.status==='closed'?(l.closed_on_time?'Yes':'No'):'']));
  B('Confirmed repayments');ROW(['#','Principal','Late fees','Total'],1);rs.forEach(r=>ROW([r.id,Rs(r.principal_paid),Rs(r.late_fee_paid),Rs(r.total_paid)]));
  B('Totals');KV('Processing fees paid',Rs(ls.filter(l=>l.disbursed_at).reduce((s,l)=>s+l.disbursal_fee,0)));KV('Late fees paid',Rs(rs.reduce((s,r)=>s+r.late_fee_paid,0)));KV('Outstanding principal',Rs(ls.filter(l=>OPEN.includes(l.status)).reduce((s,l)=>s+outP(l),0)));
 }
 d.save(name+'.pdf');
 }catch(e){msg='Could not create PDF: '+e.message;draw()}}


const SETS=[['fee_rate_bps','Fee Rate (bps)',1],['late_fee_rate_bps_per_day','Daily Late Fee (bps)',1],['term_days','Term (Days)',1],['grace_days','Grace Period (Days)',1],['late_fee_max_days','Max Late Days',1],['start_limit','Starting Limit (₹)',100],['limit_step','Limit Step (₹)',100],['auto_approve_pct','Auto-Approve (%)',1],['min_loan','Minimum Loan (₹)',100],['queue_expiry_days','Queue Expiry (Days)',1]];
const settingsView=()=>'<div class="card"><h2>Rule parameters</h2><p class="mu sm">Changes apply to new loans and future fees. Fees already on a loan stay as agreed. 100 bps = 1%.</p>'+SETS.map(([k,l,dv])=>'<label class="f" for="s_'+k+'">'+l+'</label><input id="s_'+k+'" type="number" inputmode="decimal" step="any" value="'+D.set[k]/dv+'">').join('')+'<button class="ok blk" style="margin-top:14px" data-a="saverules">Save Rules</button></div>';

// ---- PIN lock (local to this device; the real security is still the Google login + database rules)
let locked=false,showPin=false,fails=0,idleT,pinBuf='',pinBusy=false,pinErr='';
const pk=()=>'emerger-pin:'+(me&&me.id),hasPin=()=>{try{return !!localStorage.getItem(pk())}catch(e){return false}};
const pinLen=()=>{try{return (JSON.parse(localStorage.getItem(pk())||'null')||{}).n||0}catch(e){return 0}};
const b64=u=>btoa(String.fromCharCode(...u)),unb=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const PIN_IT=600000;
async function hp(pin,salt,it){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);return b64(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:unb(salt),iterations:it||150000,hash:'SHA-256'},k,256)))}
async function checkPin(pin){const v=JSON.parse(localStorage.getItem(pk())||'null');return !!v&&await hp(pin,v.s,v.i)===v.h}
const bump=()=>{clearTimeout(idleT);if(me&&hasPin()&&!locked)idleT=setTimeout(()=>{locked=true;pinBuf='';draw()},300000)};
['click','keydown','mousemove','touchstart'].forEach(e=>document.addEventListener(e,bump,{passive:true}));
function pinModal(){const n=pinLen()||8;
 return'<div class="md full" id="modal-pin" role="dialog" aria-modal="true" aria-label="App locked"><div class="box"><div class="brand" style="background:rgba(255,255,255,.14)">🔒</div><h2>Enter your PIN</h2><div class="dots">'+Array.from({length:n},(_,i)=>'<i class="'+(i<pinBuf.length?'on':'')+'"></i>').join('')+'</div><div class="sm" style="opacity:.85">Attempt '+(fails+1)+' of 5</div><div class="sm" style="color:#FCA5A5;min-height:22px;margin-top:4px">'+esc(pinErr)+'</div><div class="pad">'+[1,2,3,4,5,6,7,8,9].map(k=>'<button type="button" data-k="'+k+'">'+k+'</button>').join('')+(pinLen()?'<button type="button" class="x" tabindex="-1" aria-hidden="true"></button>':'<button type="button" data-k="ok" aria-label="Submit PIN">✓</button>')+'<button type="button" data-k="0">0</button><button type="button" data-k="del" aria-label="Delete">⌫</button></div><button class="g" data-a="logout">Sign out</button></div></div>'}
async function pinTry(){if(pinBusy)return;pinBusy=true;let ok=false;try{ok=pinBuf.length>=4&&await checkPin(pinBuf)}catch(e){}pinBusy=false;
 if(ok){locked=false;fails=0;pinBuf='';pinErr='';msg='';bump();draw();return}
 fails++;pinBuf='';pinErr='Wrong PIN';if(fails>=5){fails=0;locked=false;pinErr='';await sb.auth.signOut();return}renderModals()}
async function pinKey(k){if(!locked||pinBusy)return;
 if(k==='del')pinBuf=pinBuf.slice(0,-1);else if(k==='ok'){await pinTry();return}else if(pinBuf.length<8)pinBuf+=k;
 pinErr='';renderModals();const n=pinLen();if(k!=='del'&&n&&pinBuf.length===n)await pinTry()}
document.addEventListener('click',e=>{const k=e.target.closest('[data-k]');if(k){e.preventDefault();pinKey(k.dataset.k)}});
document.addEventListener('keydown',e=>{if(!locked)return;if(/^\d$/.test(e.key))pinKey(e.key);else if(e.key==='Backspace')pinKey('del');else if(e.key==='Enter'&&!pinLen())pinKey('ok')});
const pinCard=()=>'<div class="card"><h2>PIN lock</h2><p class="mu sm">'+(hasPin()?'A PIN is set. The app locks after 5 minutes idle and on every launch.':'Set a 6 to 8 digit PIN. The app will lock after 5 minutes idle and on every launch.')+' It is a convenience lock for this device only, not strong protection: anyone with access to this browser profile can bypass it. 5 wrong tries log you out.</p><input id="pin" type="password" inputmode="numeric" maxlength="8" placeholder="'+(hasPin()?'New PIN':'PIN')+'" autocomplete="off"><div class="row"><button data-a="pinsave">'+(hasPin()?'Change PIN':'Set PIN')+'</button>'+(hasPin()?'<button class="r" data-a="pinoff">Remove PIN</button>':'')+'<button class="g" data-a="pinui">Close</button></div></div>';

// ---- merchant QR scanner (camera frames are decoded on this device by vendor/jsQR.js; nothing is uploaded)
const UPIRE=/^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,48}$/;
let scan=false,man=false,scStream=null,scStarting=false,scT=0;
function parseUpi(s){try{const t=String(s).trim();if(!/^upi:\/\/pay\?/i.test(t))return null;const u=new URL(t.replace(/^upi:\/\/pay/i,'https://x.invalid/pay')),pa=(u.searchParams.get('pa')||'').trim(),pn=(u.searchParams.get('pn')||'').trim(),am=parseFloat(u.searchParams.get('am')||'');
 if(!UPIRE.test(pa))return null;return{upi:pa,name:(pn||pa).slice(0,80),amt:am>0?Math.round(am*100):0,fixed:am>0}}catch(e){return null}}
function scanModal(){return'<div class="md" id="modal-qr-scanner" role="dialog" aria-modal="true" aria-label="Scan merchant QR"><div class="box"><h2>Scan &amp; Pay Merchant</h2>'+
 (man?'<label class="f" for="mupi">Merchant UPI ID</label><input id="mupi" placeholder="shop@okhdfcbank" autocapitalize="none" autocomplete="off"><label class="f" for="mnm">Merchant name (optional)</label><input id="mnm" placeholder="Shop name" autocomplete="off"><div class="row"><button class="ok blk" data-a="mmanual">Continue</button></div><p class="mu sm" id="scm"></p>'
  :'<div class="vf"><video id="scv" playsinline muted></video><div class="ret"></div></div><p class="mu sm" id="scm">Point the camera at the merchant’s UPI QR code.</p>')+
 '<div class="row"><button class="g" style="flex:1" data-a="scanman">'+(man?'Use camera instead':'Enter Merchant UPI ID Manually')+'</button><button class="o" data-a="scanclose">Close</button></div></div></div>'}
const scMsg=t=>{const m=$('scm');if(m)m.textContent=t};
async function scanStart(v){if(scStream||scStarting)return;scStarting=true;
 try{if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)throw 0;const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
  if(!scan||!$('scv')){s.getTracks().forEach(t=>t.stop());scStarting=false;return}
  scStream=s;v.srcObject=s;await v.play();scanLoop(v)}
 catch(e){scStream=null;scMsg('Camera not available. Use “Enter Merchant UPI ID Manually” instead.')}scStarting=false}
function scanStop(){clearTimeout(scT);if(scStream){scStream.getTracks().forEach(t=>t.stop());scStream=null}}
function scanLoop(v){const cv=document.createElement('canvas'),cx=cv.getContext('2d',{willReadFrequently:true});
 const tick=()=>{if(!scStream)return;
  if(v.readyState>=2&&v.videoWidth&&window.jsQR){const w=Math.min(640,v.videoWidth),h=Math.round(w*v.videoHeight/v.videoWidth);cv.width=w;cv.height=h;cx.drawImage(v,0,0,w,h);
   const c=jsQR(cx.getImageData(0,0,w,h).data,w,h,{inversionAttempts:'dontInvert'});
   if(c&&c.data){const p=parseUpi(c.data);if(p){useMerchant(p);return}scMsg('That is not a UPI payment QR. Try the merchant’s QR.')}}
  scT=setTimeout(tick,120)};tick()}
function useMerchant(p){mch=p;scan=false;man=false;scanStop();msg='';draw()}
function scanAfterRender(){const v=$('scv');if(v&&scan&&!scStream)scanStart(v);else if(!v&&scStream)scanStop()}
function modalsHtml(){return locked?pinModal():scan?scanModal():rd!==null?agrModal():''}

window.ACT2={
 readopen(d){rd=+d.id;agrRead=false},readclose(){rd=null;mLoan=null;agrRead=false},
 async sign_loan(d){if(!agrRead){msg='Read the whole agreement to the end first.';return}
  const l=D.loans.find(x=>x.id===+d.id),txt=agrText(l,U(l.member_id)),h=await sha256hex(txt);
  const {error}=await sb.rpc('sign_loan',{lid:l.id,txt,h});
  if(error){msg=error.message;return}
  msg='Signed. The owner will send the payout.';mk='s';rd=null;agrRead=false;await load()},
 scanopen(){scan=true;man=false;rd=null},scanclose(){scan=false;man=false},scanman(){man=!man},
 mmanual(){const u=($('mupi').value||'').trim(),n=($('mnm').value||'').trim();if(!UPIRE.test(u)){scMsg('Enter a valid UPI ID, for example shop@okhdfcbank.');msg='';return}
  useMerchant({upi:u,name:(n||u).slice(0,80),amt:0,fixed:false})},
 merch_cancel(){mch=null},
 merch_read(){const a=P('mamt');if(!(a>0)){msg='Enter the amount to pay the merchant.';return}
  if(a<D.set.min_loan){msg='Minimum amount is '+fm(D.set.min_loan)+'.';return}
  const f=fee(a);if(a+f>me.current_limit){msg='This needs '+fm(a+f)+' of credit, above your limit of '+fm(me.current_limit)+'.';return}
  mch.amt=a;mLoan={principal:a+f,disbursal_fee:f,loan_type:'merchant_qr',merchant_name:mch.name,merchant_upi:mch.upi};rd='m';agrRead=false},
 async merch_sign(){if(!agrRead){msg='Read the whole agreement to the end first.';return}
  const txt=agrText(mLoan,me),h=await sha256hex(txt),bill=mLoan.principal-mLoan.disbursal_fee;
  const {error}=await sb.rpc('request_and_sign_merchant_loan',{bill,m_upi:mch.upi,m_name:mch.name,txt,h});
  if(error){msg=error.message;rd=null;mLoan=null;agrRead=false;return}
  msg='Signed. The owner will review and pay the merchant.';mk='s';rd=null;mLoan=null;mch=null;agrRead=false;await load()},
 pinui(){showPin=!showPin},
 async pinsave(){const p=$('pin').value;if(!/^\d{6,8}$/.test(p)){msg='PIN must be 6 to 8 digits.';return}
  const s=b64(crypto.getRandomValues(new Uint8Array(16)));localStorage.setItem(pk(),JSON.stringify({s,i:PIN_IT,n:p.length,h:await hp(p,s,PIN_IT)}));msg='PIN saved.';mk='s';showPin=false;bump()},
 async pinoff(){if(!confirmRemove){confirmRemove=true;msg='Press Remove PIN again to confirm.';mk='i';return}confirmRemove=false;localStorage.removeItem(pk());showPin=false;msg='PIN removed.';mk='s'},
 async saverules(){let n=0;for(const [k,,dv] of SETS){const el=$('s_'+k);if(!el)continue;const v=Math.round(parseFloat(el.value)*dv);if(!Number.isFinite(v)||v===D.set[k])continue;
   const {error}=await sb.rpc('update_setting',{k,v});if(error){msg=error.message;mk='e';await load();return}n++}
  msg=n?'Rules saved ('+n+' changed).':'No changes to save.';mk=n?'s':'i';await load()},
 async ledgerpdf(){const {data,error}=await sb.from('ledger_entries').select('*').order('id',{ascending:false}).range(0,4999);if(error){msg=error.message;return}D.ledAll=data||[];makePdf('ledger')}};
let confirmRemove=false;

// UPI hand-off: opens the user's UPI app with payee and exact amount filled in
let payStep=null;
const appLinks=u=>'<p class="mu sm">Or open directly: <a class="l" href="'+u.replace('upi://pay','tez://upi/pay')+'">Google Pay</a> · <a class="l" href="'+u.replace('upi://pay','phonepe://pay')+'">PhonePe</a> · <a class="l" href="'+u.replace('upi://pay','paytmmp://pay')+'">Paytm</a></p>';
function repayBox(l,oP){const o=D.owner||{};
 if(!payStep||payStep.loan!==l.id){const lf=lfDue(l);return'<div class="sep"></div><h3>Repayment</h3><label class="f" for="ra">Principal to repay (₹)</label><input id="ra" type="number" inputmode="decimal" value="'+oP/100+'"><div id="pr" class="bd sm">Pay '+fm(oP+lf)+' = '+fm(oP)+' principal'+(lf?' + '+fm(lf)+' late fees':'')+' (no repayment fee)</div><button class="ok blk" data-a="payupi" data-id="'+l.id+'">Continue to UPI</button>'+(o.upi_id?'<div class="row"><span class="mu sm">Pay '+esc(o.name||'the owner')+' · '+esc(o.upi_id)+'</span>'+cpBtn(o.upi_id)+'</div>':'')}
 return'<div class="sep"></div><h3>Pay '+fm(payStep.total)+' to '+esc(o.name||'the owner')+'</h3><div class="row"><a class="btn ok" style="flex:1" href="'+payStep.url+'">Open my UPI app</a></div><div class="row">'+cpBtn(o.upi_id)+cpBtn((payStep.total/100).toFixed(2),'Copy Amount')+'</div>'+appLinks(payStep.url)+qr(payStep.url)+'<p class="mu sm">If your bank blocks the payment, use Copy UPI ID and Copy Amount, or Share QR to your payment app, and pay from there. On a computer, scan the QR with your phone. After paying, copy the UTR / reference from your UPI app and enter it here.</p><label class="f" for="utr">12-digit UTR / reference</label><input id="utr" placeholder="UTR / reference" inputmode="numeric"><div class="row"><button class="ok" style="flex:1" data-a="submit_repayment" data-id="'+l.id+'">I Have Paid, Submit UTR</button><button class="g" data-a="payback">Back</button></div>'}
Object.assign(window.ACT2,{
 async exportcsv(){let out='';const safe=v=>{v=String(v??'');return '"'+((/^[=+\-@\t\r]/.test(v)?"'":'')+v).replace(/"/g,'""')+'"'};
  for(const t of ['loans','repayments','late_fees','ledger_entries','limit_history','audit_log','profiles']){
   const {data}=await sb.from(t).select('*').range(0,9999);if(!data||!data.length)continue;const c=Object.keys(data[0]);
   out+='# '+t+'\n'+c.join(',')+'\n'+data.map(r=>c.map(k=>safe(r[k])).join(',')).join('\n')+'\n\n'}
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([out],{type:'text/csv'}));a.download='emerger-backup-'+ist()+'.csv';a.click();msg='Backup downloaded. Keep it somewhere safe and private.';mk='s'},
 payupi(d){const l=D.loans.find(x=>x.id===+d.id),a=P('ra'),o=D.owner||{};
  if(!o.upi_id){msg='Owner UPI ID not found.';return}
  if(a<=0||a>outP(l)){msg='Enter a principal between ₹0.01 and '+fm(outP(l));return}
  const total=a+lfDue(l),url=upi(o.upi_id,o.name||'Owner',total,'Emerger repay loan #'+l.id);
  payStep={loan:l.id,amt:a,total,url};msg='Finish the payment in your UPI app, then come back and enter the UTR.';mk='i';location.href=url},
 payback(){payStep=null;msg=''}});
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js').catch(()=>{});
