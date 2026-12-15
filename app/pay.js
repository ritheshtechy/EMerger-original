// Pay: pay anyone by UPI through the member's own UPI app, and keep a private spending ledger (PRD v2.2).
// EMerger never moves this money, never sees the UPI PIN and cannot check with the bank: status is self-confirmed.
// An attempt is saved on the phone (and on the server when online) BEFORE the UPI app opens, so nothing is lost.
// Five starting categories; the member can rename, remove or add (kept on this phone)
const PDEF=['Food','Grocery','Travel','Bills','Shopping'];
const PAPPS=[['gpay','Google Pay','tez://upi/pay'],['phonepe','PhonePe','phonepe://pay'],['paytm','Paytm','paytmmp://pay'],['bhim','BHIM','upi://pay'],['any','Other UPI app','upi://pay']];
// A shop's QR (merchant code other than 0000) may open the UPI app with the amount filled in; payments to people may not.
const isShop=d=>d.method==='qr'&&!!d.mc&&d.mc!=='0000';
const ckey=()=>'emerger-pcats:'+(me&&me.id);
function pcatList(){try{const v=JSON.parse(localStorage.getItem(ckey())||'null');return Array.isArray(v)&&v.length?v:PDEF.slice()}catch(e){return PDEF.slice()}}
const pcatSave=a=>{try{localStorage.setItem(ckey(),JSON.stringify(a))}catch(e){}};
const PST={paid:['ok','Self-confirmed','check'],failed:['bad','Failed','x'],pending:['wa','Pending','clock'],cancelled:['','Cancelled','x']};
const PMETH={qr:'QR',upi_id:'UPI ID',mobile:'Mobile number'};
const UPI_RE=/^[A-Za-z0-9._-]{2,200}@[A-Za-z][A-Za-z0-9.-]{1,63}$/,MOB_RE=/^[6-9]\d{9}$/;
let payMode=null,payDraft=null,presult=null,pres={st:null,cat:null},pf={q:'',m:'',c:'all',s:'all',k:'all'},pscan=null,payBooted=false;

// ---- attempts kept on this phone until the server has them (works offline and across app restarts)
const pkey=()=>'emerger-pay:'+(me&&me.id);
const pload=()=>{try{return JSON.parse(localStorage.getItem(pkey())||'[]')}catch(e){return[]}};
const psave=a=>{try{localStorage.setItem(pkey(),JSON.stringify(a.slice(-200)))}catch(e){}};
const payApp=()=>{try{return localStorage.getItem('emerger-papp')||'any'}catch(e){return'any'}};
const payMask=(u,m)=>m?maskMob(m):u?String(u).split('@')[0].slice(0,2)+'•••@'+String(u).split('@')[1]:'';
const payWho=x=>x.payee_name||(x.payee_mobile?maskMob(x.payee_mobile):x.payee_upi||'');
function payRows(){const srv=(D.pay||[]).filter(x=>!x.deleted_at),have=new Set(srv.map(x=>x.attempt_id)),loc=pload(),out=srv.map(x=>{const l=loc.find(y=>y.aid===x.attempt_id);
  return l&&l.result&&!l.rsynced?{...x,status:l.result.st,category:l.result.cat||x.category,note:l.result.note??x.note,local:true}:x});
 loc.filter(l=>!have.has(l.aid)&&!l.deleted).forEach(l=>out.push({attempt_id:l.aid,method:l.method,payee_name:l.payee_name,payee_upi:l.payee_upi,payee_mobile:l.payee_mobile,amount:l.amount,note:(l.result&&l.result.note)??l.note,
  category:(l.result&&l.result.cat)||'Uncategorised',status:l.result?l.result.st:'pending',upi_ref:l.result&&l.result.ref,upi_app:l.upi_app,created_at:l.at,local:true}));
 return out.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))}
const payPending=()=>me&&D&&me.role!=='owner'?payRows().filter(x=>x.status==='pending'):[];
async function paySync(){if(!navigator.onLine||!me||me.role==='owner')return;let a=pload(),changed=false;
 for(const x of a){try{
  if(!x.synced){const {error}=await sb.rpc('pay_start_attempt',{aid:x.aid,meth:x.method,pname:x.payee_name||null,pupi:x.payee_upi||null,pmob:x.payee_mobile||null,amt:x.amount,note:x.note||null,app:x.upi_app||null,tref:x.tr||null,mc:x.mc||null,at:x.at});
   if(error){x.err=error.message;continue}x.synced=true;changed=true}
  if(x.result&&!x.rsynced){const r1=await sb.rpc('pay_record_result',{aid:x.aid,st:x.result.st,ref:x.result.ref||null});if(r1.error)continue;
   const r2=await sb.rpc('pay_set_category',{aid:x.aid,cat:x.result.cat||'Uncategorised',note:x.result.note||null});if(r2.error)continue;x.rsynced=true;changed=true}
 }catch(e){}}
 a=a.filter(x=>!(x.synced&&x.rsynced)&&Date.now()-Date.parse(x.at)<30*864e5);psave(a);if(changed)await load()}
// When the member comes back from the UPI app, ask how it went (a web app gets no result from the UPI app)
function payReturned(){if(!me||me.role==='owner'||presult||locked)return;const a=pload(),x=a.slice().reverse().find(l=>!l.result&&!l.asked&&Date.now()-Date.parse(l.at)<6*36e5);
 if(!x)return;x.asked=true;psave(a);presult=x.aid;pres={st:null,cat:null};renderModals()}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)setTimeout(payReturned,300)});
addEventListener('online',()=>paySync());
function payAfterLoad(){if(!me||me.role==='owner')return;paySync();if(!payBooted){payBooted=true;setTimeout(()=>{payReturned();const n=payPending().length;
 if(n&&!presult&&!msg){msg=n+' payment'+(n>1?'s':'')+' to confirm in Pay.';mk='i';banner()}},400)}}

// ---- QR: the camera in the browser (BarcodeDetector, or jsQR loaded on demand), or a photo of the code
function payParse(t){t=String(t||'').trim();if(!/^upi:\/\/pay\?/i.test(t))return'This QR is not a UPI payment code.';
 const q=new URLSearchParams(t.slice(t.indexOf('?')+1)),pa=(q.get('pa')||'').trim();if(!UPI_RE.test(pa))return'This QR has no valid UPI ID.';
 const cu=q.get('cu');if(cu&&cu.toUpperCase()!=='INR')return'Only payments in rupees are supported.';
 let am=null;const a=(q.get('am')||'').trim();if(a){if(!/^\d+(\.\d{1,2})?$/.test(a)||+a<=0||+a>1e8)return'This QR has an invalid amount.';am=Math.round(+a*100)}
 return{pa,pn:(q.get('pn')||'').trim().slice(0,100),am,tn:(q.get('tn')||'').trim().slice(0,200),tr:(q.get('tr')||'').trim().slice(0,64),mc:(q.get('mc')||'').trim().slice(0,8)}}
let jsqrLib=null;const loadJsQR=()=>window.jsQR?Promise.resolve():jsqrLib||(jsqrLib=new Promise((ok,no)=>{const s=document.createElement('script');s.src='vendor/jsQR.js';s.onload=ok;s.onerror=()=>{jsqrLib=null;no(new Error('could not load the QR reader'))};document.head.appendChild(s)}));
async function qrDetector(){
 if('BarcodeDetector' in window){try{const bd=new BarcodeDetector({formats:['qr_code']});return async src=>{const r=await bd.detect(src);return r[0]&&r[0].rawValue}}catch(e){}}
 await loadJsQR();const cv=document.createElement('canvas'),g=cv.getContext('2d',{willReadFrequently:true});
 return async src=>{const w=src.videoWidth||src.naturalWidth||src.width,h=src.videoHeight||src.naturalHeight||src.height;if(!w||!h)return null;
  const sc=Math.min(1,1000/Math.max(w,h));cv.width=Math.round(w*sc);cv.height=Math.round(h*sc);g.drawImage(src,0,0,cv.width,cv.height);
  const r=jsQR(g.getImageData(0,0,cv.width,cv.height).data,cv.width,cv.height);return r&&r.data}}
function stopScan(){if(pscan){clearTimeout(pscan.t);if(pscan.st)pscan.st.getTracks().forEach(t=>t.stop());pscan=null}}
async function payScan(){const v=$('pqv');if(!v)return;stopScan();
 try{const st=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});pscan={st};v.srcObject=st;await v.play();const det=await qrDetector();
  const tick=async()=>{if(!pscan)return;const vv=$('pqv');if(!vv||tab!=='pay'||payMode!=='qr'){stopScan();return}
   try{const t=await det(vv);if(t){stopScan();payScanned(t);return}}catch(e){}pscan.t=setTimeout(tick,300)};tick()}
 catch(e){stopScan();msg='The camera is not available. Use "Scan from a photo", or type the UPI ID.';mk='i';banner()}}
function payScanned(t){const r=payParse(t);
 if(typeof r==='string'){msg=r;mk='e';srv=false;draw();return}
 payDraft={method:'qr',payee_upi:r.pa,payee_name:r.pn,amount:r.am,fixed:!!r.am,note:r.tn,tr:r.tr,mc:r.mc};payMode='form';msg='';draw()}
function payAfterDraw(){if(pscan&&$('pqv')&&$('pqv').srcObject!==pscan.st){$('pqv').srcObject=pscan.st;$('pqv').play().catch(()=>{})}if(pscan&&(tab!=='pay'||payMode!=='qr'))stopScan()}

// ---- screens
const pmonth=d=>new Date(d).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}).slice(0,7);
const mlabel=m=>new Date(m+'-01T00:00:00').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
const payCats=()=>{const fixed=pcatList(),own=[...new Set(payRows().map(x=>x.category).filter(c=>c&&c!=='Uncategorised'&&!fixed.includes(c)))];return{fixed,own}};
const PCOL=['var(--brand)','var(--gold)','#5B7FD6','#C2564B','#7A5AB8','#2E9C8E','#B07A2A','#6B7A8F'];
function payForm(){const d=payDraft||{},mob=payMode==='mobile'||d.method==='mobile',qrd=d.method==='qr';
 return'<div class="card"><div class="row sb nw mt0"><h2>'+(qrd?'Pay from QR':mob?'Pay to a mobile number':'Pay to a UPI ID')+'</h2><button class="txt sm" data-a="pay_close">Cancel</button></div>'+
  (mob?'<label class="f" for="py-m">Mobile number</label><div class="pfx"><span>+91</span><input id="py-m" type="tel" inputmode="numeric" maxlength="14" autocomplete="off" placeholder="98765 43210" value="'+esc(d.payee_mobile||'')+'"></div>'
   :'<label class="f" for="py-u">UPI ID</label><input id="py-u" class="mono" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="name@bank" value="'+esc(d.payee_upi||'')+'"'+(qrd?' readonly':'')+'>')+
  '<label class="f" for="py-n">Name (optional)</label><input id="py-n" autocomplete="off" maxlength="100" placeholder="Who you are paying" value="'+esc(d.payee_name||'')+'"'+(qrd&&d.payee_name?' readonly':'')+'>'+
  '<label class="f" for="py-a">Amount (₹)</label><input id="py-a" type="number" inputmode="decimal" min="0" placeholder="0" value="'+(d.amount?d.amount/100:'')+'"'+(d.fixed?' readonly':'')+'>'+(d.fixed?'<p class="help">Amount set by the QR code.</p>':'')+
  '<label class="f" for="py-t">Note (optional)</label><input id="py-t" maxlength="200" autocomplete="off" placeholder="What is it for?" value="'+esc(d.note||'')+'">'+
  '<button class="blk mt" data-a="pay_go" data-cf="1">Review payment</button><p class="help cn">You pay in your own UPI app. EMerger never asks for your UPI PIN.</p></div>'}
function payView(){const rows=payRows(),pend=rows.filter(x=>x.status==='pending'),cm=pmonth(Date.now()),mrows=rows.filter(x=>x.status==='paid'&&pmonth(x.created_at)===cm),tot=mrows.reduce((s,x)=>s+x.amount,0);
 let o='<div class="paybtns mt" role="group" aria-label="Ways to pay"><button data-a="pay_qr">'+ic('qr',26)+'Scan QR</button><button data-a="pay_upi">'+ic('at',26)+'UPI ID</button><button data-a="pay_mobile">'+ic('phone',26)+'Mobile number</button></div>';
 if(payMode==='qr')o+='<div class="card"><div class="row sb nw mt0"><h2>Scan a UPI QR</h2><button class="txt sm" data-a="pay_close">Cancel</button></div><video id="pqv" class="qrv" playsinline muted aria-label="Camera preview"></video>'+
  '<p class="help cn">Point the camera at a shop or personal UPI QR code.</p><label class="btn ghost blk" for="pqf">'+ic('download',18)+'Scan from a photo</label><input id="pqf" type="file" accept="image/*" class="vh"></div>';
 else if(payMode==='form'||payMode==='upi'||payMode==='mobile')o+=payForm();
 // this month
 const by={};mrows.forEach(x=>{by[x.category]=(by[x.category]||0)+x.amount});const cats=Object.entries(by).sort((a,b)=>b[1]-a[1]);
 o+='<div class="card"><div class="row sb nw mt0"><h2>This month</h2><span class="mu sm">'+mlabel(cm)+'</span></div><div class="big" aria-label="'+sayM(tot)+' spent this month">'+fm(tot)+'</div><p class="mu sm">Spent through Pay ('+mrows.length+' payment'+(mrows.length===1?'':'s')+', self-confirmed)</p>'+
  (cats.length?'<div class="stack" role="img" aria-label="'+esc(cats.map(([c,v])=>c+' '+fm(v)).join(', '))+'">'+cats.map(([c,v],i)=>'<i style="width:'+(v*100/tot)+'%;background:'+PCOL[i%PCOL.length]+'"></i>').join('')+'</div><div class="lg">'+cats.map(([c,v],i)=>'<span><i style="background:'+PCOL[i%PCOL.length]+'"></i>'+esc(c)+' '+fm(v)+'</span>').join('')+'</div>':'')+'</div>';
 if(pend.length)o+=sec('To confirm','<span class="chip wa">'+pend.length+'</span>')+'<div class="card">'+pend.map(x=>'<div class="tx">'+ibb('clock','wa')+'<div class="bd"><b>'+fm(x.amount)+' to '+esc(payWho(x))+'</b><span class="mu sm">'+fdt(x.created_at)+(x.local?' · saved on this phone':'')+'</span></div><button class="sec2 cp" data-a="pay_confirm" data-id="'+esc(x.attempt_id)+'">Confirm now</button></div>').join('')+'</div>';
 // ledger
 const {fixed,own}=payCats(),months=[...new Set(rows.map(x=>pmonth(x.created_at)))];
 let L=rows.filter(x=>(!pf.m||pmonth(x.created_at)===pf.m)&&(pf.c==='all'||x.category===pf.c)&&(pf.s==='all'||x.status===pf.s)&&(pf.k==='all'||x.method===pf.k));
 if(pf.q){const q=pf.q.toLowerCase();L=L.filter(x=>[x.payee_name,x.payee_upi,x.payee_mobile,x.note,x.category,(x.amount/100).toString(),fm(x.amount)].join(' ').toLowerCase().includes(q))}
 const opt=(v,t,cur)=>'<option value="'+esc(v)+'"'+(v===cur?' selected':'')+'>'+esc(t)+'</option>';
 o+=sec('Pay ledger','<span class="chip">'+ic('lock',13)+'Only you</span>')+'<input id="pq" type="search" placeholder="Search payee, note or amount" aria-label="Search payments" autocomplete="off" value="'+esc(pf.q)+'">'+
  '<div class="pfil"><select id="pfm" aria-label="Month">'+opt('','All months',pf.m)+months.map(m=>opt(m,mlabel(m),pf.m)).join('')+'</select><select id="pfc" aria-label="Category">'+opt('all','All categories',pf.c)+fixed.concat(own,['Uncategorised']).map(c=>opt(c,c,pf.c)).join('')+'</select>'+
  '<select id="pfs" aria-label="Status">'+opt('all','All statuses',pf.s)+Object.keys(PST).map(k=>opt(k,PST[k][1],pf.s)).join('')+'</select><select id="pfk" aria-label="Method">'+opt('all','All methods',pf.k)+Object.keys(PMETH).map(k=>opt(k,PMETH[k],pf.k)).join('')+'</select></div>'+
  '<div class="card">'+(L.length?L.map(x=>{const [c,t,i]=PST[x.status]||PST.pending,id=esc(x.attempt_id);
   return'<details class="hist"><summary>'+ibb(i,c||'gr')+'<div class="bd"><b>'+esc(payWho(x))+'</b><span class="mu sm">'+fdt(x.created_at)+' · '+esc(x.category)+'</span></div><div class="rt"><b'+(x.status==='paid'?'':' class="mu"')+'>'+fm(x.amount)+'</b><span class="chip '+c+'">'+t+'</span></div></summary>'+
    '<div class="box">'+kv('Paid to',esc(x.payee_mobile?maskMob(x.payee_mobile):payMask(x.payee_upi)))+kv('Method',PMETH[x.method]||'')+(x.upi_app?kv('UPI app',esc((PAPPS.find(a=>a[0]===x.upi_app)||[0,x.upi_app])[1])):'')+(x.upi_ref?kv('UPI reference','<span class="mono">'+esc(x.upi_ref)+'</span>'):'')+(x.local?kv('Saved','on this phone, will sync'):'')+'</div>'+
    (x.status==='pending'?'<button class="sec2 blk" data-a="pay_confirm" data-id="'+id+'">Confirm result</button>':'')+
    '<label class="f" for="pc-'+id+'">Category</label><select id="pc-'+id+'">'+fixed.concat(own,['Uncategorised']).map(cc=>opt(cc,cc,x.category)).join('')+'</select>'+
    '<label class="f" for="pn-'+id+'">Note</label><input id="pn-'+id+'" maxlength="200" value="'+esc(x.note||'')+'">'+
    '<div class="row"><button class="sec2 cp" data-a="pay_edit" data-id="'+id+'">Save changes</button><button class="ghost cp" data-a="pay_del" data-cf="1" data-id="'+id+'">Delete</button></div></details>'}).join('')
   :empty(rows.length?'No payments match.':'No payments yet. Scan a QR to pay and it will show here.','wallet'))+
  '<details class="mt"><summary>Edit categories</summary>'+pcatList().map((c,i)=>'<div class="row nw mt0"><input id="pce'+i+'" maxlength="40" value="'+esc(c)+'" aria-label="Category name"><button class="ghost cp" data-a="pcat_ren" data-i="'+i+'">Save</button><button class="ghost cp" data-a="pcat_del" data-i="'+i+'" aria-label="Remove '+esc(c)+'">'+ic('x',16)+'</button></div>').join('')+
   '<div class="row nw"><input id="pcadd" maxlength="40" placeholder="New category" aria-label="New category"><button class="sec2 cp" data-a="pcat_add">'+ic('plus',16)+'Add</button></div><p class="help">Renaming changes future payments; past records keep their name.</p></details>'+
  '<div class="two mt"><button class="ghost" data-a="pay_csv">'+ic('download',18)+'CSV</button><button class="ghost" data-a="pay_pdf">'+ic('download',18)+'Month PDF</button></div><p class="help cn">Self-confirmed: EMerger cannot check payments with your bank.</p></div>';
 return o}

// "How did the payment go?" sheet, shown when the member returns from the UPI app
function payResultHtml(){if(!presult)return'';const x=payRows().find(r=>r.attempt_id===presult);if(!x){presult=null;return''}
 const {fixed,own}=payCats(),prev=payRows().find(r=>r!==x&&r.category!=='Uncategorised'&&((x.payee_upi&&r.payee_upi===x.payee_upi)||(x.payee_mobile&&r.payee_mobile===x.payee_mobile))),
  chip=c=>'<button type="button" data-pcat="'+esc(c)+'" class="'+(pres.cat===c?'on':'')+(prev&&prev.category===c&&pres.cat!==c?' sug':'')+'" aria-pressed="'+(pres.cat===c)+'">'+esc(c)+'</button>';
 return'<div class="md" id="modal-pay" role="dialog" aria-modal="true" aria-labelledby="pr-t"><div class="sheet"><div class="grab"></div><h2 id="pr-t">How did the payment go?</h2><p class="mu">'+fm(x.amount)+' to <b>'+esc(payWho(x))+'</b></p>'+
  '<div class="seg" role="group" aria-label="Result">'+[['paid','Paid'],['failed','Failed'],['pending','Not sure'],['refused','App refused it']].map(([k,t])=>'<button type="button" data-pst="'+k+'" class="'+(pres.st===k?'on':'')+'" aria-pressed="'+(pres.st===k)+'">'+t+'</button>').join('')+'</div>'+
  '<p class="f">Category'+(prev?' <span class="mu sm">· last time: '+esc(prev.category)+'</span>':'')+'</p><div class="chips pcats">'+fixed.map(chip).join('')+'</div>'+
  '<label class="f" for="pcn">Or a new category</label><input id="pcn" maxlength="40" autocomplete="off" placeholder="For example Gym">'+
  '<label class="f" for="pnote">Note (optional)</label><input id="pnote" maxlength="200" autocomplete="off" value="'+esc(x.note||'')+'">'+
  '<label class="f" for="pref">UPI reference (optional)</label><input id="pref" class="mono" maxlength="35" autocomplete="off" inputmode="numeric" placeholder="UTR or transaction ID">'+
  '<div class="two"><button class="ghost" data-x="1">Later</button><button data-a="pay_save" id="psave"'+(pres.st?'':' disabled')+'>Save</button></div></div></div>'}
document.addEventListener('click',e=>{const s=e.target.closest('[data-pst]'),c=e.target.closest('[data-pcat]'),a=e.target.closest('[data-papp]');
 if(s){pres.st=s.dataset.pst;document.querySelectorAll('[data-pst]').forEach(b=>{const on=b===s;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});const sv=$('psave');if(sv)sv.disabled=false}
 if(c){pres.cat=pres.cat===c.dataset.pcat?null:c.dataset.pcat;document.querySelectorAll('[data-pcat]').forEach(b=>{const on=b.dataset.pcat===pres.cat;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)})}
 if(a){try{localStorage.setItem('emerger-papp',a.dataset.papp)}catch(err){}document.querySelectorAll('[data-papp]').forEach(b=>{const on=b===a;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)})}});
document.addEventListener('input',e=>{if(e.target.id==='pq'){pf.q=e.target.value;draw()}});
document.addEventListener('change',e=>{const i=e.target.id;if(i==='pfm')pf.m=e.target.value;else if(i==='pfc')pf.c=e.target.value;else if(i==='pfs')pf.s=e.target.value;else if(i==='pfk')pf.k=e.target.value;else if(i==='pqf'){payPhoto(e.target.files[0]);return}else return;draw()});
async function payPhoto(f){if(!f)return;try{const det=await qrDetector(),img=new Image();img.src=URL.createObjectURL(f);await img.decode();const t=await det(img);URL.revokeObjectURL(img.src);
 if(!t){msg='No QR code found in that photo. Try again closer to the code.';mk='e';srv=false;banner();return}stopScan();payScanned(t)}catch(e){msg='Could not read that photo.';mk='e';srv=false;banner()}}

// ---- draft from the form, review sheet, redirect to the UPI app
function payReadForm(){const d=Object.assign({},payDraft||{}),mob=!!$('py-m');d.method=d.method==='qr'?'qr':mob?'mobile':'upi_id';
 if(mob)d.payee_mobile=($('py-m').value||'').replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,'');else d.payee_upi=($('py-u').value||'').trim();
 d.payee_name=($('py-n').value||'').trim();d.note=($('py-t').value||'').trim();if(!d.fixed)d.amount=P('py-a');return d}
function payLink(d,app){const base=(PAPPS.find(a=>a[0]===app)||PAPPS[4])[2],q=['pa='+encodeURIComponent(d.payee_upi).replace('%40','@'),'pn='+encodeURIComponent(d.payee_name||d.payee_upi),'am='+(d.amount/100).toFixed(2),'cu=INR'];
 if(d.note)q.push('tn='+encodeURIComponent(d.note.slice(0,80)));if(d.tr)q.push('tr='+encodeURIComponent(d.tr));if(d.mc)q.push('mc='+encodeURIComponent(d.mc));return base+'?'+q.join('&')}
Object.assign(CF,{
 pay_go(){const d=payReadForm();
  if(d.method==='mobile'&&!MOB_RE.test(d.payee_mobile||''))return'Enter a valid 10 digit mobile number (starts with 6, 7, 8 or 9).';
  if(d.method!=='mobile'&&!UPI_RE.test(d.payee_upi||''))return'Enter a valid UPI ID, like name@bank.';
  if(!(d.amount>0))return'Enter the amount to pay.';if(d.amount>1e10)return'That amount is too large.';
  payDraft=d;const who=d.payee_name||(d.method==='mobile'?d.payee_mobile:d.payee_upi),dup=payRows().find(x=>x.amount===d.amount&&(x.payee_upi===d.payee_upi&&d.payee_upi||x.payee_mobile===d.payee_mobile&&d.payee_mobile)&&Date.now()-Date.parse(x.created_at)<2*6e4),cur=payApp();
  return{t:'Pay '+fm(d.amount)+'?',b:'<div class="box">'+row('To',esc(who))+row(d.method==='mobile'?'Mobile':'UPI ID','<span class="mono">'+esc(d.method==='mobile'?'+91 '+d.payee_mobile:d.payee_upi)+'</span>')+row('Amount',fm(d.amount),'tot')+(d.note?row('Note',esc(d.note)):'')+'</div>'+
   (dup?'<div class="note">You saved '+fm(d.amount)+' to this payee '+R((Date.now()-Date.parse(dup.created_at))/1000)+' seconds ago. Check it is not a double payment.</div>':'')+
   '<p class="f">Pay with</p><div class="chips papps" role="group" aria-label="UPI app">'+PAPPS.map(([k,t])=>'<button type="button" data-papp="'+k+'" class="'+(k===cur?'on':'')+'" aria-pressed="'+(k===cur)+'">'+t+'</button>').join('')+'</div>'+
   (isShop(d)?'<p class="mu sm">Your UPI app opens with the shop and amount filled in.':d.method==='mobile'?'<p class="mu sm">Your UPI app opens with this number\'s UPI ID (<span class="mono">'+esc(d.payee_mobile)+'@upi</span>) and <b>'+fm(d.amount)+'</b> filled in. <b>Check the bank name your UPI app shows</b> before you pay; if it is not the right person, go back. Google Pay leaves the amount out: paste it.':'<p class="mu sm">Your UPI app opens with <b>'+esc(who)+'</b> and <b>'+fm(d.amount)+'</b> filled in. Google Pay leaves the amount out for payments to people: EMerger copies it, so paste it there.')+' Then come back to EMerger to save the result.</p>',ok:'Open UPI app'}},
 pay_del(d){const x=payRows().find(r=>r.attempt_id===d.id);return{t:'Delete this record?',b:'<p>'+fm(x.amount)+' to <b>'+esc(payWho(x))+'</b> will be removed from your Pay ledger. This does not cancel or refund the payment.</p>',ok:'Delete',no:'Keep it',bad:1}}});
Object.assign(ACT2,{
 pay_qr(){payMode='qr';payDraft=null;setTimeout(payScan,50)},pay_upi(){stopScan();payMode='upi';payDraft={method:'upi_id'}},pay_mobile(){stopScan();payMode='mobile';payDraft={method:'mobile'}},pay_close(){stopScan();payMode=null;payDraft=null},
 async pay_go(){const d=payDraft;if(!d)return;const app=payApp(),aid=crypto.randomUUID(),x={aid,method:d.method==='qr'?'qr':d.method,payee_name:d.payee_name||null,payee_upi:d.method==='mobile'?null:d.payee_upi,payee_mobile:d.method==='mobile'?d.payee_mobile:null,
   amount:d.amount,note:d.note||null,upi_app:app,tr:d.tr||null,mc:d.mc||null,at:new Date().toISOString(),synced:false};
  const a=pload();a.push(x);psave(a);   // saved on the phone first, so nothing is lost
  if(navigator.onLine){try{const r=await Promise.race([sb.rpc('pay_start_attempt',{aid,meth:x.method,pname:x.payee_name,pupi:x.payee_upi,pmob:x.payee_mobile,amt:x.amount,note:x.note,app,tref:x.tr,mc:x.mc,at:x.at}),new Promise(ok=>setTimeout(()=>ok({error:{message:'slow'}}),2500))]);
   if(!r.error){const b=pload(),y=b.find(z=>z.aid===aid);if(y){y.synced=true;psave(b)}}}catch(e){}}
  payMode=null;payDraft=null;
  if(isShop(d)){msg='Opening your UPI app… Come back here to save the result.';mk='i';const u=payLink(x,app);setTimeout(()=>{location.href=u},300);return}
  // a person: the app opens with the UPI ID, name and amount filled in (Google Pay: the amount is copied to paste).
  // A mobile number is opened as that number's UPI ID (number@upi); the UPI app shows the verified bank name before paying.
  const am=(x.amount/100).toFixed(2),pa=x.method==='mobile'?x.payee_mobile+'@upi':x.payee_upi,ok=await copyText(noAmount(app)?am:pa);
  msg=noAmount(app)?(ok?'Amount '+fm(x.amount)+' copied. ':'')+'Your UPI app opens with the payee filled in: paste or enter '+fm(x.amount)+' and pay, then come back here.'
   :'Your UPI app opens with the payee and '+fm(x.amount)+' filled in.'+(x.method==='mobile'?' Check the name it shows is the right person.':'')+' Pay, then come back here.';mk='i';
  openLink(upiPersonLink(app,pa,x.payee_name||(x.method==='mobile'?'+91 '+x.payee_mobile:''),x.note,am))},
 pay_confirm(d){presult=d.id;pres={st:null,cat:null}},
 async pay_save(){const x=payRows().find(r=>r.attempt_id===presult);if(!x||!pres.st){msg='Choose Paid, Failed or Not sure.';return}
  const nc=($('pcn')&&$('pcn').value.trim().slice(0,40))||'';if(nc&&!pcatList().some(c=>c.toLowerCase()===nc.toLowerCase()))pcatSave(pcatList().concat(nc));const cat=(nc||pres.cat||x.category||'Uncategorised').slice(0,40),note=($('pnote')&&$('pnote').value.trim())||null,ref=($('pref')&&$('pref').value.replace(/\s+/g,''))||null;
  let st=pres.st;if(st==='refused'){if(x.upi_app&&x.upi_app!=='any')setNoAmount(x.upi_app,true);st='failed'}const refused=pres.st==='refused',a=pload();let y=a.find(z=>z.aid===presult);if(!y){y={aid:presult,synced:true,at:x.created_at,amount:x.amount,method:x.method};a.push(y)}y.result={st,cat,note,ref};y.rsynced=false;y.asked=true;psave(a);
  presult=null;pres={st:null,cat:null};msg=refused?'Saved as failed. Next time EMerger opens '+((PAPPS.find(p=>p[0]===x.upi_app)||[0,'that app'])[1])+' without the amount: paste it there.':st==='paid'?'Saved in your Pay ledger.':st==='failed'?'Saved as failed. It does not count as spending.':'Saved as pending. We will ask again next time.';mk='s';await paySync();if(!navigator.onLine)draw()},
 async pay_edit(d){const x=payRows().find(r=>r.attempt_id===d.id);if(!x)return;const cat=$('pc-'+d.id).value,note=$('pn-'+d.id).value.trim()||null;
  if(x.local&&!(D.pay||[]).some(r=>r.attempt_id===d.id)){const a=pload(),y=a.find(z=>z.aid===d.id);if(y){y.result={...(y.result||{st:'pending'}),cat,note};y.rsynced=false;psave(a)}msg='Saved on this phone.';mk='s';return}
  const {error}=await sb.rpc('pay_set_category',{aid:d.id,cat,note});if(error){msg=error.message;srv=true;return}msg='Updated.';mk='s';await load()},
 async pay_del(d){const a=pload(),y=a.find(z=>z.aid===d.id);if(y&&!y.synced){psave(a.filter(z=>z.aid!==d.id));msg='Deleted.';mk='s';return}
  const {error}=await sb.rpc('pay_delete',{aid:d.id});if(error){msg=error.message;srv=true;return}psave(pload().filter(z=>z.aid!==d.id));msg='Deleted from your Pay ledger.';mk='s';await load()},
 pay_csv(){const rows=payRows().filter(x=>!pf.m||pmonth(x.created_at)===pf.m),safe=v=>{v=String(v??'');return'"'+((/^[=+\-@\t\r]/.test(v)?"'":'')+v).replace(/"/g,'""')+'"'},
   cols=['created_at','payee_name','payee_upi','payee_mobile','amount_rupees','category','status','method','upi_app','upi_ref','note'];
  const out=cols.join(',')+'\n'+rows.map(x=>cols.map(k=>safe(k==='amount_rupees'?(x.amount/100).toFixed(2):k==='status'?(PST[x.status]||[0,x.status])[1]:x[k])).join(',')).join('\n');
  const l=document.createElement('a');l.href=URL.createObjectURL(new Blob([out],{type:'text/csv'}));l.download='emerger-pay-'+(pf.m||'all')+'.csv';l.click();msg='Pay ledger downloaded. It holds personal data; keep it private.';mk='s'},
 pay_pdf(){makePdf('pay',pf.m||pmonth(Date.now()))},
 pcat_add(){const v=($('pcadd').value||'').trim().slice(0,40),a=pcatList();if(!v){msg='Type a category name.';return}if(a.some(c=>c.toLowerCase()===v.toLowerCase())){msg=v+' is already in your list.';return}a.push(v);pcatSave(a);msg='Added '+v+'.';mk='s'},
 pcat_ren(d){const a=pcatList(),i=+d.i,v=($('pce'+i).value||'').trim().slice(0,40);if(!v){msg='Type a category name.';return}if(a.some((c,j)=>j!==i&&c.toLowerCase()===v.toLowerCase())){msg=v+' is already in your list.';return}a[i]=v;pcatSave(a);msg='Renamed.';mk='s'},
 pcat_del(d){const a=pcatList();if(a.length<=1){msg='Keep at least one category.';return}const [r]=a.splice(+d.i,1);pcatSave(a);msg='Removed '+r+'. Past payments keep it.';mk='s'}});
