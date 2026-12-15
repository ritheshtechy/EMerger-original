// PDFs, PIN lock, agreement reader, settings and UPI helpers
const Rs=p=>'Rs '+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const IC={back:'<path d="M15 5l-7 7 7 7"/>',right:'<path d="M9 5l7 7-7 7"/>',at:'<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',phone:'<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18h2"/>',home:'<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h4.5V14h4v5.5h4.5V10"/>',history:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 2"/>',user:'<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c0-3.8 3.4-6 7.5-6s7.5 2.2 7.5 6"/>',inbox:'<path d="M3 13.5 6 5h12l3 8.5V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13.5h5l1.2 3h5.6l1.2-3h5"/>',wallet:'<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H18a1 1 0 0 1 1 1v1.5"/><path d="M3 7.5v10A2.5 2.5 0 0 0 5.5 20H20a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H5.5A2.5 2.5 0 0 1 3 7.5z"/><circle cx="16.5" cy="14" r="1.2"/>',users:'<circle cx="9" cy="8" r="3.4"/><path d="M2.8 20c0-3.4 2.8-5.4 6.2-5.4s6.2 2 6.2 5.4"/><circle cx="17.5" cy="9" r="2.4"/><path d="M17.5 14.4c2.4 0 3.9 1.5 3.9 4"/>',chart:'<path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/>',gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 14.5a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h0a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5h0a1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v0a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',bell:'<path d="M6 9a6 6 0 0 1 12 0c0 6.2 2 7.2 2 7.2H4s2-1 2-7.2"/><path d="M10 20a2 2 0 0 0 4 0"/>',lock:'<rect x="5" y="11" width="14" height="9.5" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',up:'<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>',down:'<path d="M12 5v14M5.5 12.5 12 19l6.5-6.5"/>',copy:'<rect x="9" y="9" width="11" height="11" rx="2.2"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H16"/>',share:'<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1"/>',check:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',file:'<path d="M7 3h7l5 5v12.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5z"/><path d="M14 3v5h5M9.5 13h5M9.5 16.5h5"/>',send:'<path d="M21.5 2.5 11 13M21.5 2.5l-6.8 19-3.7-8.5L2.5 9.3z"/>',plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',refresh:'<path d="M20 11a8 8 0 0 0-14.5-3.8L4 9M4 4v5h5M4 13a8 8 0 0 0 14.5 3.8L20 15M20 20v-5h-5"/>',out:'<path d="M9 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H9M16 16l4-4-4-4M20 12H9"/>',shield:'<path d="M12 3 4.5 6v5.5c0 4.5 3 8 7.5 9.5 4.5-1.5 7.5-5 7.5-9.5V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',bolt:'<path d="M13 2.5 4.5 13.5H11L10 21.5l8.5-11H12z"/>',x:'<path d="M6 6l12 12M18 6 6 18"/>',pct:'<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.2"/><circle cx="17" cy="17" r="2.2"/>',trend:'<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',alert:'<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.5v.1"/>',pen:'<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',download:'<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>',qr:'<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2.5v2.5M20 14v.1M14 20h.1M17 20h3v-3"/>'};
const ic=(n,s)=>'<svg class="ic" width="'+(s||20)+'" height="'+(s||20)+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(IC[n]||'')+'</svg>';
const ini=n=>String(n||'?').trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()||'?';
const av=(n,c)=>'<span class="av'+(c?' '+c:'')+'" aria-hidden="true">'+esc(ini(n))+'</span>';
const ibb=(n,c)=>'<span class="ibb '+(c||'')+'">'+ic(n,c&&c.includes('sm')?18:22)+'</span>';
const qr=t=>{try{const q=qrcode(0,'M');q.addData(t);q.make();return'<div class="row nw"><img class="qrimg" alt="UPI QR code" src="'+q.createDataURL(4,2)+'"><button type="button" class="ghost" data-share="'+esc(t)+'">'+ic('share',18)+'Share QR</button></div>'}catch(e){return''}};
const cpBtn=(v,l)=>v?'<button type="button" class="ghost cp" data-copy="'+esc(v)+'" aria-label="'+esc(l||'Copy UPI ID')+'">'+ic('copy',16)+(l||'Copy UPI ID')+'</button>':'';
async function copyText(v){try{await navigator.clipboard.writeText(v);return true}catch(e){const x=document.createElement('textarea');x.value=v;x.style.cssText='position:fixed;opacity:0';document.body.appendChild(x);x.select();let ok=false;try{ok=document.execCommand('copy')}catch(_){}x.remove();return ok}}
const flash=(b,t)=>{const o=b.innerHTML;b.innerHTML=ic(t.includes('✓')?'check':'alert',16)+t.replace(' ✓','');const z=document.getElementById('banner-zone');if(z&&!z.innerHTML)z.setAttribute('aria-label',t);setTimeout(()=>{b.innerHTML=o},1500)};
const qrBlob=url=>new Promise(res=>{const q=qrcode(0,'M');q.addData(url);q.make();const n=q.getModuleCount(),k=10,m=4,sz=(n+2*m)*k,cv=document.createElement('canvas');cv.width=cv.height=sz;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,sz,sz);g.fillStyle='#000';for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))g.fillRect((c+m)*k,(r+m)*k,k,k);cv.toBlob(res,'image/png')});
// Copy and Share buttons carry no data-a, so they never redraw the page (typed UTRs are kept)
document.addEventListener('click',async e=>{
 const c=e.target.closest('[data-copy]');if(c){e.preventDefault();flash(c,await copyText(c.dataset.copy)?'Copied ✓':'Copy failed');return}
 const ua=e.target.closest('[data-upiapp]');if(ua){e.preventDefault();const d=ua.dataset,ok=await copyText(d.am);
  msg=noAmount(d.upiapp)?(ok?'Amount ₹'+d.am+' copied. ':'')+'Your UPI app opens with the payee filled in: paste or enter ₹'+d.am+' and pay, then come back here.':'Your UPI app opens with the payee and ₹'+d.am+' filled in. Check them, pay, then come back here.';mk='i';banner();
  openLink(upiPersonLink(d.upiapp,d.pa,d.pn,d.tn,d.am));return}
 const st=e.target.closest('[data-shtxt]');if(st){e.preventDefault();try{if(navigator.share)await navigator.share({text:st.dataset.shtxt});else flash(st,await copyText(st.dataset.shtxt)?'Copied ✓':'Copy failed')}catch(err){}return}
 const s=e.target.closest('[data-share]');if(!s)return;e.preventDefault();
 try{const u=new URL(s.dataset.share.replace('upi://pay','https://x.invalid/pay')),pa=u.searchParams.get('pa'),pn=u.searchParams.get('pn'),am=u.searchParams.get('am');
  const text='Pay '+(am?'Rs '+am+' ':'')+'to '+pn+' · UPI ID: '+pa,blob=await qrBlob(s.dataset.share),f=new File([blob],'upi-qr.png',{type:'image/png'});
  if(navigator.canShare&&navigator.canShare({files:[f]}))await navigator.share({files:[f],title:'Pay via UPI',text});
  else{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='upi-qr.png';a.click();flash(s,'QR saved ✓')}}
 catch(err){if(err&&err.name!=='AbortError')flash(s,'Share failed')}});

// ---- Loan agreement: one text is used for the in-app reader, the saved signature record and the PDF
function agrText(l,m){const S=D.set,o=D.owner||{};
 return['## Parties','Lender: '+(o.name||'Lender')+' (UPI '+(o.upi_id||'')+')','Borrower: '+m.full_name+' ('+(m.email||'')+', mobile '+(m.mobile||'')+', UPI '+m.upi_id+')',
 '## Loan terms','Principal (the amount you must repay): '+Rs(l.principal),'Processing fee ('+S.fee_rate_bps/100+'% of principal): '+Rs(l.disbursal_fee)+', deducted from the amount paid out','Amount you will receive: '+Rs(l.principal-l.disbursal_fee),'Term: '+S.term_days+' days from payout. The due date is set when the lender pays out.','Interest: none.',
 '## Repayment','You may repay in parts or in full on or before the due date. There is no fee on repayment; the only fee is the processing fee above. Payment is made by UPI to the lender and counts only after the lender confirms it against the UTR.',
 '## Late payment','If principal remains after the due date plus a grace period of '+S.grace_days+' days, a late fee of '+S.late_fee_rate_bps_per_day/100+'% of the outstanding principal is charged per day for up to '+S.late_fee_max_days+' days. Accrued late fees are payable together with each repayment. After that period the loan is marked defaulted and your account is suspended.',
 '## Credit limit','Your limit is currently '+Rs(m.current_limit||0)+'. It may be increased after an on-time full repayment, up to the pool ceiling, and may be changed or withdrawn by the lender.',
 '## Electronic acceptance','By clicking "I agree, e-sign" you confirm that you have read this whole agreement, that you understand it, and that you accept it. Your acceptance is recorded with your account, the date and time, and a fingerprint of this exact text. This is a template and not legal advice.'].reduce((a,x)=>a+(x.startsWith('## ')?(a?'\n\n':'')+x:'\n'+x),'')}
const agrHtml=t=>t.split('\n\n').map(b=>{const ln=b.split('\n');return'<h3>'+esc(ln[0].replace(/^## /,''))+'</h3>'+ln.slice(1).map(x=>'<p>'+esc(x)+'</p>').join('')}).join('');
const sha256hex=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
let rd=null,agrRead=false,agrSrv=null; // agrSrv: the agreement text from the server, the only text that can be signed
function signBox(l){return'<div class="info">Approved. Read the agreement to the end, then e-sign it. Signing is unlocked when you reach the end.</div><button class="blk mt" data-a="readopen" data-id="'+l.id+'">'+ic('pen',18)+'Read and sign agreement</button>'}
function agrModal(){const l=D.loans.find(x=>x.id===rd);if(!l)return'';const m=U(l.member_id),txt=agrSrv||'Loading the agreement…',S=D.set;
 const kt='<div class="keyt" aria-label="Key terms">'+kv('Principal',fm(l.principal))+kv('You receive',fm(l.principal-l.disbursal_fee))+kv('You repay',fm(l.principal))+kv('Due','within '+S.term_days+' days of payout')+kv('Late fee',S.late_fee_rate_bps_per_day/100+'% a day after '+S.grace_days+' grace days')+'</div>';
 return'<div class="reader" id="modal-agreement" role="dialog" aria-modal="true" aria-labelledby="agr-t"><div class="rh"><div class="r"><button class="txt" data-a="readclose" aria-label="Close agreement">'+ic('x',22)+'</button><b id="agr-t">Loan agreement</b><span class="mu sm" id="agrpct">0% read</span></div><div class="pbar" role="progressbar" aria-label="Reading progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="agrbar"><i id="agrp"></i></div></div>'+
  '<div id="agr" tabindex="0"><div class="in">'+kt+agrHtml(txt)+'<p class="mu cn" style="margin-top:24px">End of agreement</p></div></div>'+
  '<div class="rf"><div class="in"><p class="mu sm cn" id="agrhint">'+(agrRead?'You have read the whole agreement.':'Scroll to the end to unlock signing')+'</p><p class="sm cn mu">Signing as <b>'+esc(m.full_name)+'</b> · saved with a unique fingerprint (SHA-256)</p><button class="blk mt" id="signb" data-a="sign_loan" data-id="'+rd+'"'+(agrRead?'':' disabled')+'>'+ic('pen',18)+'I agree, e-sign</button></div></div></div>'}
function agrCheck(){const e=$('agr');if(!e)return;const max=e.scrollHeight-e.clientHeight,pc=max<=4?100:Math.min(100,Math.round(e.scrollTop*100/max));
 if(pc>=99)agrRead=true;const p=$('agrp'),t=$('agrpct'),bar=$('agrbar');if(p)p.style.width=(agrRead?100:pc)+'%';if(t)t.textContent=(agrRead?100:pc)+'% read';if(bar)bar.setAttribute('aria-valuenow',agrRead?100:pc);
 if(agrRead){const b=$('signb'),h=$('agrhint');if(b&&b.disabled){b.disabled=false;if(h)h.textContent='You have read the whole agreement. You can now e-sign.'}}}
document.addEventListener('scroll',e=>{if(e.target&&e.target.id==='agr')agrCheck()},true);

let pdfLib=null;
const loadPdf=()=>pdfLib||(pdfLib=new Promise((ok,no)=>{const x=document.createElement('script');x.src='vendor/jspdf.umd.min.js';x.onload=ok;x.onerror=()=>{pdfLib=null;no(new Error('could not load the PDF tool'))};document.head.appendChild(x)}));
async function makePdf(kind,id){
 try{
 if(!window.jspdf){msg='Preparing PDF…';mk='i';banner();await loadPdf();msg='';banner()}
 const {jsPDF}=window.jspdf,d=new jsPDF({unit:'pt',format:'a4'}),S=D.set,o=D.owner||{};let y=56;
 const pg=()=>{if(y>790){d.addPage();y=50}};
 const H=t=>{d.setFont('helvetica','bold');d.setFontSize(15);d.text(t,40,y);y+=24};
 const B=t=>{pg();d.setFont('helvetica','bold');d.setFontSize(10.5);y+=6;d.text(t,40,y);y+=15};
 const T=t=>{d.setFont('helvetica','normal');d.setFontSize(10);d.splitTextToSize(t,515).forEach(x=>{pg();d.text(x,40,y);y+=13.5})};
 const KV=(a,b)=>{pg();d.setFont('helvetica','bold');d.setFontSize(10);d.text(a,40,y);d.setFont('helvetica','normal');d.text(String(b),230,y);y+=14};
 const ROW=(c,bold)=>{pg();d.setFont('helvetica',bold?'bold':'normal');d.setFontSize(9);[40,95,215,320,420].forEach((x,i)=>c[i]!=null&&d.text(String(c[i]),x,y));y+=13};
 const stamp='Generated '+new Date().toLocaleString()+' by the EMerger app.';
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
 }else if(kind==='fund'){
  const b=D.funds.find(x=>x.id==id),m=U(b.member_id);name='Fund-Agreement-'+b.id;
  H('Fund Agreement - Fund #'+b.id);T(stamp);
  (b.agreement_text||'').split('\n\n').forEach(blk=>{const ln=blk.split('\n');B(ln[0].replace(/^## /,''));ln.slice(1).forEach(x=>T(x))});
  B('Signature');T('Accepted electronically by '+(b.signed_name||m.full_name)+' on '+new Date(b.signed_at).toLocaleString()+' (account '+(m.email||'')+'). Agreement fingerprint (SHA-256): '+(b.agreement_hash||''));
  B('Status');KV('Status',b.status);KV('Amount in the fund',Rs(b.balance));if(b.start_date)KV('Started',b.start_date);if(b.maturity_date)KV('Matures',b.maturity_date);
 }else if(kind==='pay'){
  const rows=payRows().filter(x=>pmonth(x.created_at)===id),paid=rows.filter(x=>x.status==='paid');name='EMerger-Pay-'+id;
  H('Pay statement - '+mlabel(id));T(stamp);T(me.full_name+'. Payments made in your own UPI apps and recorded by you in EMerger (self-confirmed, not checked with the bank).');
  KV('Spent (paid)',Rs(paid.reduce((s,x)=>s+x.amount,0)));KV('Payments',String(paid.length));
  const by={};paid.forEach(x=>{by[x.category]=(by[x.category]||0)+x.amount});B('By category');Object.entries(by).sort((a,b)=>b[1]-a[1]).forEach(([c,v])=>KV(c,Rs(v)));
  B('All records');ROW(['Date','Payee','Category','Amount','Status'],1);rows.forEach(x=>ROW([new Date(x.created_at).toLocaleDateString(),String(payWho(x)).slice(0,20),String(x.category).slice(0,16),Rs(x.amount),(PST[x.status]||[0,x.status])[1]]));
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
 }catch(e){msg='Could not create PDF: '+e.message;mk='e';draw()}}


// [key, label, multiplier from what the owner types to the stored value, unit, plain-language helper]
const SETS=[['fee_rate_bps','Processing fee',100,'%',v=>'Taken once at payout. ₹1,000 loan → fee '+fm(R(100000*v/10000))],
 ['late_fee_rate_bps_per_day','Late fee per day',100,'%',v=>v/100+'% of unpaid principal per day, after the grace period'],
 ['term_days','Loan term',1,'days',v=>'Members repay within '+v+' days of payout'],
 ['grace_days','Grace period',1,'days',v=>'No late fee for '+v+' days after the due date'],
 ['late_fee_max_days','Late fee days before default',1,'days',v=>'After this, the loan is defaulted and the member suspended'],
 ['start_limit','Starting limit',100,'₹',v=>'Limit for new members'],
 ['limit_step','Limit raise',100,'₹',v=>'Added after each on-time loan'],
 ['auto_approve_pct','Instant approval up to',1,'% of limit',v=>'Requests up to '+v+'% of a limit skip your approval'],
 ['min_loan','Minimum loan',100,'₹',v=>'Smallest amount a member can request'],
 ['queue_expiry_days','Queue and signing expiry',1,'days',v=>'Queued or unsigned requests expire after '+v+' days'],
 ['funds_enabled','Emerger Fund on (1) or off (0)',1,'',v=>v?'Members can open new funds':'New funds are off; existing funds keep running'],
 ['fund_rate_bps','Fund interest',100,'% a year',v=>'₹1,000 in a fund earns about '+fm(R(100000*v/10000/12))+' a month'],
 ['fund_early_fee_bps','Fund early withdrawal fee',100,'%',v=>'Taken from the amount withdrawn before maturity'],
 ['fund_min','Fund minimum',100,'₹',v=>'Smallest amount to invest or withdraw']];
const setFmt=(s,v)=>s[3]==='₹'?fm(v):s[3]===''?String(v):(v/s[2])+(s[3]==='%'||s[3]==='% of limit'||s[3]==='% a year'?'%':' '+s[3]);
const settingsView=()=>'<div class="card"><p class="mu sm">Changes apply to new loans and future fees. Loans already made keep their terms.</p>'+SETS.filter(s=>D.set[s[0]]!==undefined).map(s=>{const [k,l,dv,u,h]=s;return'<div class="setrow"><div class="r"><label for="s_'+k+'">'+l+'</label><span class="u">'+(u==='₹'?'<span class="mu">₹</span>':'')+'<input id="s_'+k+'" type="number" inputmode="decimal" step="any" min="0" value="'+D.set[k]/dv+'">'+(u!=='₹'?'<span class="mu sm">'+u+'</span>':'')+'</span></div><p class="help" id="sh_'+k+'">'+h(D.set[k])+'</p></div>'}).join('')+'<button class="blk mt" data-a="saverules" data-cf="1">Review changes</button></div>';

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
 return'<div class="md full" id="modal-pin" role="dialog" aria-modal="true" aria-label="App locked"><div class="sheet"><div class="mark" style="justify-content:center;color:#fff;margin-bottom:24px"><svg width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><circle cx="12" cy="16" r="8"/><circle cx="20" cy="16" r="8"/></svg><b>Emerger</b></div><h2 style="font-size:1.3rem">Enter your PIN</h2><div class="dots'+(pinErr?' err':'')+'" aria-label="'+pinBuf.length+' digits entered">'+Array.from({length:n},(_,i)=>'<i class="'+(i<pinBuf.length?'on':'')+'"></i>').join('')+'</div><div class="sm" role="alert" style="min-height:22px;font-weight:700;color:#FFE0DB">'+(pinErr?esc(pinErr)+' · '+(5-fails)+' tries left':'')+'</div><div class="pad">'+[1,2,3,4,5,6,7,8,9].map(k=>'<button type="button" data-k="'+k+'">'+k+'</button>').join('')+(pinLen()?'<button type="button" class="x" tabindex="-1" aria-hidden="true"></button>':'<button type="button" data-k="ok" aria-label="Unlock">'+ic('check',26)+'</button>')+'<button type="button" data-k="0">0</button><button type="button" data-k="del" aria-label="Delete">'+ic('x',24)+'</button></div><button class="gb" data-a="logout">Forgot PIN? Sign out</button></div></div>'}
async function pinTry(){if(pinBusy)return;pinBusy=true;let ok=false;try{ok=pinBuf.length>=4&&await checkPin(pinBuf)}catch(e){}pinBusy=false;
 if(ok){locked=false;fails=0;pinBuf='';pinErr='';msg='';bump();draw();return}
 fails++;pinBuf='';pinErr='Wrong PIN';if(fails>=5){fails=0;locked=false;pinErr='';await sb.auth.signOut();return}renderModals()}
async function pinKey(k){if(!locked||pinBusy)return;
 if(k==='del')pinBuf=pinBuf.slice(0,-1);else if(k==='ok'){await pinTry();return}else if(pinBuf.length<8)pinBuf+=k;
 pinErr='';renderModals();const n=pinLen();if(k!=='del'&&n&&pinBuf.length===n)await pinTry()}
document.addEventListener('click',e=>{const k=e.target.closest('[data-k]');if(k){e.preventDefault();pinKey(k.dataset.k)}});
document.addEventListener('keydown',e=>{if(!locked)return;if(/^\d$/.test(e.key))pinKey(e.key);else if(e.key==='Backspace')pinKey('del');else if(e.key==='Enter'&&!pinLen())pinKey('ok')});
const pinCard=()=>'<div class="card"><h2>PIN lock</h2><p class="mu sm" style="margin:6px 0 10px">'+(hasPin()?'A PIN is set. The app locks after 5 minutes idle and on every launch.':'Choose 6 to 8 digits. The app locks after 5 minutes idle and on every launch.')+' This is a convenience lock for this device. Use your phone\'s own screen lock too. 5 wrong tries sign you out.</p><input id="pin" type="password" inputmode="numeric" maxlength="8" placeholder="'+(hasPin()?'New PIN':'PIN')+'" autocomplete="off"><div class="row"><button data-a="pinsave">'+(hasPin()?'Change PIN':'Set PIN')+'</button>'+(hasPin()?'<button class="bad" data-a="pinoff">Remove PIN</button>':'')+'<button class="ghost" data-a="pinui">Close</button></div></div>';

function modalsHtml(){return locked?pinModal():rd!==null?agrModal():brd?fundAgrModal():''}

window.ACT2={
 async readopen(d){agrSrv=null;const {data,error}=await sb.rpc('loan_agreement',{lid:+d.id});if(error){msg=error.message;mk='e';return}agrSrv=data;rd=+d.id;agrRead=false},readclose(){rd=null;agrRead=false;agrSrv=null},
 async sign_loan(d){if(!agrRead){msg='Read the whole agreement to the end first.';return}
  const l=D.loans.find(x=>x.id===+d.id),txt=agrSrv;if(!txt){msg='Open the agreement again.';return}const h=await sha256hex(txt);
  const {error}=await sb.rpc('sign_loan',{lid:l.id,txt,h});
  if(error){msg=error.message;return}
  msg='Signed. The owner will send '+fm(l.principal-l.disbursal_fee)+'.';mk='s';rd=null;agrRead=false;agrSrv=null;await load()},
 pinui(){showPin=!showPin},
 async pinsave(){const p=$('pin').value;if(!/^\d{6,8}$/.test(p)){msg='PIN must be 6 to 8 digits.';return}
  const s=b64(crypto.getRandomValues(new Uint8Array(16)));localStorage.setItem(pk(),JSON.stringify({s,i:PIN_IT,n:p.length,h:await hp(p,s,PIN_IT)}));msg='PIN saved.';mk='s';showPin=false;bump()},
 async pinoff(){if(!confirmRemove){confirmRemove=true;msg='Press Remove PIN again to confirm.';mk='i';return}confirmRemove=false;localStorage.removeItem(pk());showPin=false;msg='PIN removed.';mk='s'},
 async saverules(){let n=0;for(const [k,,dv] of SETS){const el=$('s_'+k);if(!el)continue;const v=Math.round(parseFloat(el.value)*dv);if(!Number.isFinite(v)||v===D.set[k])continue;
   const {error}=await sb.rpc('update_setting',{k,v});if(error){msg=error.message;mk='e';srv=true;await load();return}n++}
  msg=n?'Rules saved ('+n+' changed).':'No changes to save.';mk=n?'s':'i';await load()},
 async ledgerpdf(){const {data,error}=await sb.from('ledger_entries').select('*').order('id',{ascending:false}).range(0,4999);if(error){msg=error.message;return}D.ledAll=data||[];makePdf('ledger')}};
let confirmRemove=false;

// Paying a PERSON: the link opens the chosen UPI app with the payee's UPI ID, name and amount filled in.
// Google Pay refuses a link to a personal UPI ID that carries the amount ("You've exceeded the bank limit"),
// so for Google Pay (and any app the member marks as refusing) the amount is left out and copied to paste instead.
const UPIAPPS=[['gpay','Google Pay','tez://upi/pay'],['phonepe','PhonePe','phonepe://pay'],['paytm','Paytm','paytmmp://pay'],['bhim','BHIM','upi://pay'],['any','Other UPI app','upi://pay']];
const NOAM_DEF={gpay:true};
const noAmount=k=>{try{const v=localStorage.getItem('emerger-noam:'+k);return v===null?!!NOAM_DEF[k]:v==='1'}catch(e){return !!NOAM_DEF[k]}};
const setNoAmount=(k,v)=>{try{localStorage.setItem('emerger-noam:'+k,v?'1':'0')}catch(e){}};
const upiPersonLink=(k,pa,pn,note,am)=>(UPIAPPS.find(x=>x[0]===k)||UPIAPPS[4])[2]+'?pa='+encodeURIComponent(pa).replace('%40','@')+'&pn='+encodeURIComponent(pn||pa)+(am&&!noAmount(k)?'&am='+am:'')+'&cu=INR'+(note?'&tn='+encodeURIComponent(String(note).slice(0,40)):'');
const openLink=u=>setTimeout(()=>{location.href=u},350);
function upiHand(pa,pn,amt,note,payee){
 return'<div class="upih"><p class="f mt0">Pay in your UPI app</p><div class="upiapps">'+UPIAPPS.map(([k,t])=>'<button type="button" class="sec2" data-upiapp="'+k+'" data-pa="'+esc(pa)+'" data-pn="'+esc(pn||'')+'" data-am="'+(amt/100).toFixed(2)+'" data-tn="'+esc(note||'')+'">'+t+'</button>').join('')+'</div>'+
  '<ol class="steps"><li>Tap your UPI app. It opens with '+(payee?'<b>'+esc(payee)+'</b> (':'')+'<span class="mono">'+esc(pa)+'</span>'+(payee?')':'')+' and <b>'+fm(amt)+'</b> filled in.</li><li>Check the name and amount, then pay. Google Pay leaves the amount out for payments to people: EMerger copies it, so paste it there.</li><li>Come back here.</li></ol>'+
  '<div class="row">'+cpBtn((amt/100).toFixed(2),'Copy amount')+cpBtn(pa,'Copy UPI ID')+'</div>'+
  '<details class="mt"><summary>'+ic('qr',18)+'App shows an error? Other ways to pay</summary><p class="mu sm">Open your UPI app yourself, choose <b>Pay UPI ID</b>, paste the UPI ID and enter '+fm(amt)+'. Or share or save this QR and, in your UPI app, tap Scan and pick it from your gallery.</p>'+qr(upi(pa,pn||pa,amt,note))+'</details></div>'}
let payStep=null;
function repayBox(l,oP){const o=D.owner||{},lf=lfDue(l),pay='<b>'+esc(o.name||'the owner')+'</b> ('+esc(upiTail(o.upi_id))+')';
 if(!payStep||payStep.loan!==l.id){
  return'<h2>Repay</h2>'+(oP?'<label class="f" for="ra">Principal to repay (₹)</label><input id="ra" type="number" inputmode="decimal" value="'+oP/100+'" aria-describedby="pr-h"><p class="help" id="pr-h">You can repay part now and the rest later.</p>':'<div class="note">Principal is fully repaid. Pay the remaining late fee to close the loan.</div><input id="ra" type="hidden" value="0">')+
   '<div class="box">'+kv('Principal','<span id="pr-p">'+fm(oP)+'</span>')+kv('Late fees',fm(lf))+kv('Repayment fee','<span class="pos">None</span>')+kv('Total to pay','<span id="pr-t">'+fm(oP+lf)+'</span>','tot')+'</div>'+
   '<p class="mu sm">Pay to '+pay+'</p><button class="blk mt" data-a="payupi" data-id="'+l.id+'">'+ic('send',18)+'Pay in UPI app</button>'}
 return'<h2>Pay '+fm(payStep.total)+'</h2><p class="mu sm">to '+pay+'</p><div class="box">'+kv('UPI ID','<span class="mono">'+esc(o.upi_id)+'</span>')+kv('Amount',fm(payStep.total),'tot')+'</div>'+
  upiHand(o.upi_id,o.name||'Owner',payStep.total,'EMerger repay loan #'+l.id,o.name)+
  '<label class="f" for="utr">After paying, enter the UTR</label><div class="row nw mt0"><div class="utrw f1"><input id="utr" class="mono" placeholder="12-digit UTR" inputmode="numeric" maxlength="14" autocomplete="off"><span class="cnt" data-cnt="utr">0/12</span></div><button type="button" class="ghost cp" data-paste="utr">Paste</button></div><p class="help">Find it in your UPI app under the payment details. The owner checks their bank before confirming.</p>'+
  '<button class="blk mt" data-a="submit_repayment" data-id="'+l.id+'" data-need="utr:12" disabled>I have paid, submit</button><button class="txt blk" data-a="payback">Back</button>'}
Object.assign(window.ACT2,{
 async exportcsv(){let out='';const safe=v=>{v=String(v??'');return '"'+((/^[=+\-@\t\r]/.test(v)?"'":'')+v).replace(/"/g,'""')+'"'};
  for(const t of ['loans','repayments','late_fees','ledger_entries','limit_history','audit_log','profiles']){
   const {data}=await sb.from(t).select('*').range(0,9999);if(!data||!data.length)continue;const c=Object.keys(data[0]);
   out+='# '+t+'\n'+c.join(',')+'\n'+data.map(r=>c.map(k=>safe(r[k])).join(',')).join('\n')+'\n\n'}
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([out],{type:'text/csv'}));a.download='emerger-backup-'+ist()+'.csv';a.click();msg='Backup downloaded. Keep it somewhere safe and private.';mk='s'},
 payupi(d){const l=D.loans.find(x=>x.id===+d.id),a=P('ra'),o=D.owner||{};
  if(!o.upi_id){msg='Owner UPI ID not found.';return}
  if(a<0||a>outP(l)||(a===0&&(outP(l)>0||lfDue(l)<=0))){msg='Enter a principal between ₹0.01 and '+fm(outP(l));return}
  const total=a+lfDue(l);payStep={loan:l.id,amt:a,total};msg='Pick your UPI app below, pay '+fm(total)+', then enter the UTR here.';mk='i'},
 payback(){payStep=null;msg=''}});
if('serviceWorker' in navigator&&location.protocol.startsWith('http')){const had=!!navigator.serviceWorker.controller;
 navigator.serviceWorker.register('sw.js').catch(()=>{});
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(had){upd=true;barDraw()}})}

document.addEventListener('input',e=>{const t=e.target;if(!t.id||!t.id.startsWith('s_'))return;const s=SETS.find(x=>'s_'+x[0]===t.id);const h=s&&$('sh_'+s[0]);if(!h)return;const v=Math.round(parseFloat(t.value)*s[2]);if(Number.isFinite(v)&&v>=0)h.textContent=s[4](v)});
