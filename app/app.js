const $=i=>document.getElementById(i),R=Math.round;
const fm=p=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const P=i=>R((parseFloat($(i)&&$(i).value)||0)*100);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const NM={pending_owner_approval:'Pending approval',queued:'Queued',awaiting_signature:'Awaiting signature',awaiting_payout:'Awaiting payout',active:'Active',overdue:'Overdue',defaulted:'Defaulted',closed:'Closed',rejected:'Rejected',cancelled:'Cancelled',expired:'Expired'};
const LIVE=['pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted'],OPEN=['active','overdue','defaulted'],PAST=['closed','rejected','cancelled','expired'];
let sb,isOwnerMail=false,me=null,D=null,hasUser=false,tab=null,msg='',mk='e',busy=false,tm,booted=false,mx=null,showCash=false,mch=null,drawer=false,lfilt='all',clr;
const ist=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const dd=d=>Math.round((Date.parse(d)-Date.parse(ist()))/864e5);
const U=id=>(D.pr.find(u=>u.id===id)||{full_name:'?',upi_id:''});
const outP=l=>l.principal-D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed').reduce((s,r)=>s+r.principal_paid,0);
const lfDue=l=>D.lf.filter(f=>f.loan_id===l.id).reduce((s,f)=>s+f.amount,0)-l.late_fee_paid;
const fee=a=>R(a*D.set.fee_rate_bps/10000);
const isMQ=l=>l.loan_type==='merchant_qr';
const upi=(pa,pn,a,n)=>'upi://pay?pa='+encodeURIComponent(pa).replace('%40','@')+'&pn='+encodeURIComponent(pn)+(a?'&am='+(a/100).toFixed(2):'')+'&cu=INR&tn='+encodeURIComponent((n||'Emerger Loan').slice(0,40));
const MT=[['home','Home','🏠'],['history','History','🧾'],['profile','Profile','👤']],OT=[['inbox','Inbox','📥'],['pool','Pool','💰'],['members','Members','👥'],['reports','Reports','📊'],['settings','Settings','⚙️']];

async function boot(){
 if(!window.CFG||CFG.url.includes('YOUR-PROJECT')){$('app').innerHTML='<div class="bn e">Open <code>app/config.js</code> and paste your Supabase URL and anon key.</div>';return}
 sb=supabase.createClient(CFG.url,CFG.key,{auth:{flowType:'pkce'}});
 sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'){me=null;D=null;hasUser=false;tab=null;drawer=false;mch=null;draw()}});
 const {data}=await sb.auth.getSession();
 if(data.session)await enter();else draw();
}
async function enter(){
 const {data:{user}}=await sb.auth.getUser();
 if(!user){draw();return}
 hasUser=true;
 const r=await sb.from('profiles').select('*').eq('id',user.id).maybeSingle();
 me=r.data;
 if(!me)isOwnerMail=!!(await sb.rpc('is_owner_email')).data;
 if(me){tab=me.role==='owner'?'inbox':'home';if(hasPin())locked=true;await load();if(!booted){booted=true;sb.channel('live').on('postgres_changes',{event:'*',schema:'public'},()=>{clearTimeout(tm);tm=setTimeout(load,400)}).subscribe()}}
 draw();
}
async function load(){
 const q=(t,o)=>{let x=sb.from(t).select('*');return o?x.order(o,{ascending:false}):x};
 const [lo,re,lf,pr,nt,se,lh]=await Promise.all([q('loans','id'),q('repayments','id'),q('late_fees'),q('profiles'),sb.from('notifications').select('*').order('id',{ascending:false}).limit(20),q('settings'),sb.from('limit_history').select('*').order('id',{ascending:false}).limit(30)]);
 D={loans:lo.data||[],reps:re.data||[],lf:lf.data||[],pr:pr.data||[],nt:nt.data||[],lh:lh.data||[],set:Object.fromEntries((se.data||[]).map(s=>[s.key,+s.value]))};
 if(mx===null)mx=!(await sb.from('loans').select('loan_type').limit(1)).error;
 if(me.role==='owner'){
  const [le,au,iv,fs]=await Promise.all([sb.from('ledger_entries').select('*').order('id',{ascending:false}).limit(30),sb.from('audit_log').select('*').order('id',{ascending:false}).limit(30),q('invites','created_at'),sb.rpc('fund_summary')]);
  D.led=le.data||[];D.au=au.data||[];D.iv=iv.data||[];D.fs=fs.data;
 }
 D.owner=(await sb.rpc('owner_info')).data||{};
 if(!busy)draw();
}
const ARGS={
 request_loan:()=>({amt:P('amt')}),cancel_loan:d=>({lid:+d.id}),
 approve_loan:d=>({lid:+d.id}),reject_loan:d=>({lid:+d.id}),reject_payout:d=>({lid:+d.id}),queue_move:d=>({lid:+d.id,dir:+d.dir}),
 mark_paid:d=>({lid:+d.id,utr:($('u'+d.id).value||'').trim()}),submit_repayment:d=>({lid:+d.id,pa:payStep?payStep.amt:P('ra'),utr:($('utr').value||'').trim()}),
 confirm_repayment:d=>({rid:+d.id}),reject_repayment:d=>({rid:+d.id}),owner_cash:d=>({kind:d.k,amt:P('pa')}),
 set_limit:d=>({mid:d.id,amt:P('lm'+d.id)}),set_status:d=>({mid:d.id,st:d.v}),create_invite:()=>({}),daily_job:()=>({}),update_setting:d=>({k:d.k,v:Math.round(parseFloat($('s_'+d.k).value)*(+d.div))})};
const OK={request_loan:'Request sent to the owner.',create_invite:'Invite code created.',daily_job:'Daily job ran.',update_setting:'Setting saved.',approve_loan:'Approved.',reject_loan:'Rejected.',reject_payout:'Payout rejected.',mark_paid:'Marked as paid.',confirm_repayment:'Repayment confirmed.',reject_repayment:'Repayment rejected.',owner_cash:'Pool updated.',set_limit:'Limit updated.',set_status:'Member updated.',cancel_loan:'Request cancelled.'};
const ACT={
 async google(){const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname,queryParams:{prompt:'select_account'}}});
  if(error)msg=error.message},
 async join(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('join_app',{ic:$('ic').value.trim(),nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error)msg=error.message;else{msg='';await enter()}},
 async claim(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('claim_owner',{nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error)msg=error.message;else{msg='';await enter()}},
 async setmob(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('set_my_mobile',{mob});if(error)msg=error.message;else{msg='';await enter()}},
 async logout(){await sb.auth.signOut()},
 bell(){drawer=!drawer;if(drawer)seenAll()},
 lockbtn(){if(hasPin()){locked=true;drawer=false}else{showPin=true;drawer=false;tab=me.role==='owner'?'settings':'profile';msg='Set a PIN below to use the lock.';mk='i'}},
 cashtoggle(){showCash=!showCash}};
function mobile(){const m=($('mob').value||'').replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,'');if(!/^[6-9]\d{9}$/.test(m)){msg='Enter a valid 10 digit Indian mobile number.';return null}return m}
document.addEventListener('click',async e=>{
 const t=e.target.closest('[data-t]');if(t){tab=t.dataset.t;drawer=false;window.scrollTo(0,0);draw();return}
 const ch=e.target.closest('[data-chip]');if(ch){$('amt').value=ch.dataset.chip;prev();return}
 const lf=e.target.closest('[data-lf]');if(lf){lfilt=lf.dataset.lf;draw();return}
 const pf=e.target.closest('[data-pdf]');if(pf){e.preventDefault();makePdf(pf.dataset.pdf,pf.dataset.id);return}
 const b=e.target.closest('[data-a]');if(!b)return;const d=b.dataset;b.disabled=true;msg='';mk='e';busy=true;banner();
 try{
  const f=ACT[d.a]||ACT2[d.a];
  if(f)await f(d);
  else{
   const {error}=await sb.rpc(d.a,ARGS[d.a](d));msg=error?error.message:(OK[d.a]||'');mk=error?'e':'s';
   if(!error&&d.a==='submit_repayment'){payStep=null;msg='Repayment submitted. The owner will confirm it.'}
   if(!error&&d.a==='create_invite')tab='members';
   await load()}
 }finally{busy=false;b.disabled=false}
 fresh=mk==='s'||!msg;draw()});
document.addEventListener('input',e=>{const i=e.target.id;if(i==='amt')prev();else if(i==='ra')prevR();else if(i==='mamt'){if(mch){mch.amt=P('mamt');$('mbd').innerHTML=mBreak(mch.amt)}}});
function prev(){const a=P('amt'),f=fee(a);$('pv').textContent=a?'Fee '+fm(f)+' • You receive '+fm(a-f)+' • You owe '+fm(a)+' • due in '+D.set.term_days+' days':''}
function prevR(){const a=P('ra'),l=D.loans.find(x=>x.member_id===me.id&&OPEN.includes(x.status));if(l&&$('pr'))$('pr').textContent='Pay '+fm(a+lfDue(l))+' = '+fm(a)+' principal'+(lfDue(l)?' + '+fm(lfDue(l))+' late fees':'')+' (no repayment fee)'}
function mBreak(a){const f=fee(a);return'<div class="row"><span>Merchant receives:</span><b>'+fm(a)+'</b></div><div class="row"><span>Processing fee ('+D.set.fee_rate_bps/100+'%):</span><b>'+fm(f)+'</b></div><div class="row tot"><span>Total you owe ('+D.set.term_days+' days):</span><b>'+fm(a+f)+'</b></div>'}
const tg=l=>'<span class="tag'+(['overdue','defaulted'].includes(l.status)?' r':['queued','pending_owner_approval'].includes(l.status)?' w':l.status==='active'?' ok':'')+'">'+NM[l.status].toUpperCase()+'</span>';
const ty=l=>'<span class="tag'+(isMQ(l)?' mq':'')+'">'+(isMQ(l)?'Merchant QR':'Cash Loan')+'</span>';
const kv=(a,b,c)=>'<div class="row'+(c?' '+c:'')+'"><span class="mu">'+a+'</span><b>'+b+'</b></div>';
const onTime=mid=>{const c=D.loans.filter(l=>l.member_id===mid&&l.status==='closed');return c.length?c.filter(l=>l.closed_on_time).length+'/'+c.length+' on time':'no closed loans yet'};

// ---- pre-dashboard screens (UI_PRD 4)
function loginView(){return'<div class="center"><div class="brand">E</div><h1>Emerger Loan</h1><p class="mu">A private lending circle. Sign up or log in with your Google account. No password.</p></div><div class="card"><button class="blk" data-a="google">Continue with Google</button></div>'}
const fld=(i,l,x)=>'<label class="f" for="'+i+'">'+l+'</label><input id="'+i+'" placeholder="'+l+'"'+(x||'')+'>';
function mobView(){return'<div class="card"><h2>Add your mobile number</h2><p class="mu">Your mobile number is your unique ID in the app. It cannot be shared with another account.</p>'+fld('mob','10-Digit Indian Mobile Number',' type="tel" inputmode="numeric" autocomplete="tel"')+'<div class="row"><button class="ok" data-a="setmob">Save &amp; Continue</button><button class="g" data-a="logout">Log out</button></div></div>'}
function joinView(){const ow=isOwnerMail;
 return'<div class="card"><h2>'+(ow?'Owner setup':'Join Emerger Loan')+'</h2><p class="mu">'+(ow?'This Google account is the owner account. ':'New members need a 7-day invite code from the owner. ')+'Your mobile number is your unique ID in the app and cannot be shared with another account.</p>'+(ow?'':fld('ic','Invite Code',' autocapitalize="characters"'))+fld('nm','Full Name',' autocomplete="name"')+fld('mob','10-Digit Mobile Number',' type="tel" inputmode="numeric" autocomplete="tel"')+fld('up','Your UPI ID',' autocapitalize="none"')+'<div class="row"><button class="ok" data-a="'+(ow?'claim':'join')+'">'+(ow?'Claim Owner &amp; Open Pool':'Join Circle')+'</button><button class="g" data-a="logout">Use another account</button></div></div>'}

// ---- member interface (UI_PRD 5)
function memberView(){return tab==='history'?memberHistory():tab==='profile'?memberProfile():memberHome()}
function cashForm(){const m=me,ap=Math.floor(m.current_limit*D.set.auto_approve_pct/10000);
 return'<div class="card"><h2>Request a cash loan</h2><label class="f" for="amt">Amount (₹)</label><input id="amt" type="number" inputmode="decimal" placeholder="₹ amount"><div class="chips"><button type="button" data-chip="'+D.set.min_loan/100+'">Min</button><button type="button" data-chip="'+ap+'">'+D.set.auto_approve_pct+'% Auto-Approve</button><button type="button" data-chip="'+m.current_limit/100+'">Max</button></div><div id="pv" class="bd mu sm">Fee • You receive • You owe appear here</div><button class="blk" data-a="request_loan">Continue</button><p class="mu sm">Min '+fm(D.set.min_loan)+'. Up to '+D.set.auto_approve_pct+'% of your limit is auto-approved.</p></div>'}
function checkoutCard(){const a=mch.amt||0;
 return'<div class="card"><h2>Pay merchant</h2><div class="bd">'+kv('Merchant',esc(mch.name))+kv('UPI ID',esc(mch.upi))+'</div><label class="f" for="mamt">Amount (₹)'+(mch.fixed?' — set by the merchant QR':'')+'</label><input id="mamt" type="number" inputmode="decimal" value="'+(a?a/100:'')+'" placeholder="Bill amount"'+(mch.fixed?' readonly':'')+'><div class="bd" id="mbd">'+mBreak(a)+'</div><div class="row"><button class="ok" style="flex:1" data-a="merch_read">Read Agreement &amp; Pay</button><button class="g" data-a="merch_cancel">Cancel</button></div></div>'}
function waitCard(l){const bill=l.principal-l.disbursal_fee;
 return'<div class="card"><div class="row sb"><b>Merchant payment #'+l.id+'</b>'+tg(l)+'</div><p class="b">'+(l.status==='awaiting_payout'?'Approved. Waiting for Owner to pay Merchant…':'Waiting for Owner to pay Merchant…')+'</p><div class="bd">'+kv('Merchant',esc(l.merchant_name))+kv('UPI ID',esc(l.merchant_upi))+kv('Merchant receives',fm(bill))+kv('You will owe',fm(l.principal))+'</div>'+(l.status==='queued'?'<p class="mu sm">Queued until the pool has funds. Expires '+new Date(l.queue_expires_at).toLocaleDateString()+'.</p>':'')+(['pending_owner_approval','queued'].includes(l.status)?'<button class="g blk" data-a="cancel_loan" data-id="'+l.id+'">Cancel Request</button>':'')+'</div>'}
function loanCard(l){const oP=outP(l),lf=lfDue(l),days=dd(l.due_date),pend=D.reps.find(r=>r.loan_id===l.id&&r.status==='pending');
 return'<div class="card"><div class="row sb"><b>Loan #'+l.id+'</b><span>'+tg(l)+' '+ty(l)+'</span></div><p class="mu" style="margin:0">'+(isMQ(l)?'Paid to '+esc(l.merchant_name)+'. ':'')+'Due '+esc(l.due_date||'')+' · <b>'+(days>=0?days+' days left':-days+' days late')+'</b></p><div class="bd">'+kv('Original principal',fm(l.principal))+kv('Paid so far',fm(l.principal-oP))+kv('Accrued late fees',fm(lf))+'<div class="row tot"><span>Total remaining due</span><b>'+fm(oP+lf)+'</b></div></div><p class="mu sm" style="margin:0">Processing fee '+fm(l.disbursal_fee)+' was taken at payout and is included in the principal. <a class="l" href="#" data-pdf="agreement" data-id="'+l.id+'">Agreement PDF</a></p>'+
  (pend?'<div class="lock" style="margin-top:10px">Repayment Pending Owner Confirmation<div class="sm">'+fm(pend.total_paid)+' · UTR '+esc(pend.utr)+'</div></div>':repayBox(l,oP))+'</div>'}
function memberHome(){
 const m=me,h=D.loans.filter(l=>l.member_id===m.id),l=h.find(x=>LIVE.includes(x.status));let o='';
 const used=h.filter(x=>LIVE.includes(x.status)).reduce((s,x)=>s+(OPEN.includes(x.status)?outP(x):x.principal),0),avail=Math.max(0,m.current_limit-used),pc=m.current_limit?Math.min(100,R(used*100/m.current_limit)):0;
 o+='<div class="card hero"><div class="row sb" style="margin-top:0"><span class="mu">Available credit</span>'+(m.status!=='active'?'<span class="tag w">'+esc(m.status.toUpperCase())+'</span>':'')+'</div><div class="big">'+fm(avail)+'</div><div class="bar"><i style="width:'+pc+'%"></i></div><div class="row sb sm" style="margin:0"><span class="mu">Total limit '+fm(m.current_limit)+'</span><span class="mu">In use '+fm(used)+'</span></div><div class="sm" style="margin-top:8px">Close on time to unlock +'+fm(D.set.limit_step)+' limit</div></div>';
 if(!l&&m.status==='pending')o+='<div class="card"><h2>Waiting for approval</h2><p class="mu">The owner has to approve your account before you can borrow. You will get a notification.</p></div>';
 else if(!l){
  if(mch)o+=checkoutCard();
  else if(mx)o+='<div class="card cta"><button class="ok" data-a="scanopen">📷 Scan &amp; Pay Merchant</button><button class="o" data-a="cashtoggle">💸 Request Cash Loan</button></div>'+(showCash?cashForm():'');
  else o+=cashForm();
 }else if(isMQ(l)&&['pending_owner_approval','queued','awaiting_payout'].includes(l.status))o+=waitCard(l);
 else if(OPEN.includes(l.status))o+=loanCard(l);
 else{o+='<div class="card"><div class="row sb"><b>Loan #'+l.id+'</b>'+tg(l)+'</div><p>Principal '+fm(l.principal)+' · processing fee '+fm(l.disbursal_fee)+' · you receive '+fm(l.principal-l.disbursal_fee)+'</p>';
  if(l.status==='awaiting_signature')o+=signBox(l);
  if(['pending_owner_approval','queued'].includes(l.status))o+='<p class="mu">'+(l.status==='queued'?'Expires '+new Date(l.queue_expires_at).toLocaleDateString()+'. ':'The owner will review your request. ')+'</p><button class="g blk" data-a="cancel_loan" data-id="'+l.id+'">Cancel Request</button>';
  if(l.status==='awaiting_payout')o+='<p class="mu">Signed. The owner will send the payout.</p>';
  o+='</div>'}
 return o}
function memberHistory(){
 const past=D.loans.filter(l=>l.member_id===me.id&&PAST.includes(l.status));
 return'<h2 style="margin-top:14px">History</h2>'+(past.map(l=>{const rs=D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed');
  return'<div class="card"><div class="row sb" style="margin-top:0"><b>'+new Date(l.created_at).toLocaleDateString()+'</b><span>'+tg(l)+'</span></div><div class="row"><span>'+ty(l)+'</span>'+(l.status==='closed'?'<span class="tag '+(l.closed_on_time?'ok':'r')+'">'+(l.closed_on_time?'ON TIME':'LATE')+'</span>':'')+'</div><div class="bd">'+kv('Principal',fm(l.principal))+kv('Processing fee',fm(l.disbursal_fee))+kv('Late fees paid',fm(l.late_fee_paid))+'</div><div class="row">'+(l.signed_at?'<button class="g" data-pdf="agreement" data-id="'+l.id+'">📄 Agreement PDF</button>':'')+rs.map(r=>'<button class="g" data-pdf="receipt" data-id="'+r.id+'">🧾 Receipt PDF'+(rs.length>1?' #'+r.id:'')+'</button>').join('')+'</div></div>'}).join('')||'<div class="card mu">No past loans yet.</div>')+
  '<div class="card"><h2>Statement</h2><p class="mu sm">All your loans and repayments in one PDF.</p><button class="g" data-pdf="statement" data-id="'+me.id+'">Download statement</button></div>'}
function memberProfile(){const lh=D.lh.filter(x=>x.member_id===me.id);
 return'<div class="card"><h2>Identity</h2>'+kv('Full name',esc(me.full_name))+kv('Email',esc(me.email||''))+kv('Mobile',esc(me.mobile||''))+kv('UPI ID',esc(me.upi_id))+'</div><div class="card"><h2>Limit growth</h2>'+(lh.map(x=>'<div class="li"><b>'+fm(x.old_limit)+' → '+fm(x.new_limit)+'</b><div class="mu sm">'+esc(x.reason||'')+' · '+new Date(x.created_at).toLocaleDateString()+'</div></div>').join('')||'<span class="mu">No changes yet. Your limit grows when you close a loan on time.</span>')+'</div>'+securityCard()}
function securityCard(){return(showPin?pinCard():'')+'<div class="card"><h2>Security &amp; account</h2><div class="row"><button class="g" data-a="pinui">'+(hasPin()?'Set / Change PIN Lock':'Set PIN Lock')+'</button><button class="g" data-a="lockbtn">Lock App Now</button></div><div class="row"><button class="r" data-a="logout">Sign Out</button></div></div>'}

// ---- owner interface (UI_PRD 6)
function ownerView(){return({inbox:ownerInbox,pool:ownerPool,members:ownerMembers,reports:ownerReports,settings:ownerSettings})[tab||'inbox']()}
const inboxN=()=>D.loans.filter(l=>['pending_owner_approval','awaiting_payout'].includes(l.status)).length+D.reps.filter(r=>r.status==='pending').length;
function payRow(l){const m=U(l.member_id),mq=isMQ(l),a=l.principal-l.disbursal_fee,pa=mq?l.merchant_upi:m.upi_id,pn=mq?l.merchant_name:m.full_name,u=upi(pa,pn,a,'Emerger loan #'+l.id);
 return'<div class="li"><div class="row sb" style="margin-top:0"><b>'+esc(m.full_name)+'</b>'+ty(l)+'</div><div class="bd">'+(mq?kv('Merchant',esc(l.merchant_name))+kv('Merchant UPI',esc(l.merchant_upi))+kv('Bill amount to send','<span style="font-size:1.1rem">'+fm(a)+'</span>')+kv('Member owes',fm(l.principal)+' (bill + '+fm(l.disbursal_fee)+' fee)'):kv('Principal',fm(l.principal))+kv('Fee deducted',fm(l.disbursal_fee))+'<div class="row tot"><span>Net payout</span><b style="font-size:1.1rem">'+fm(a)+'</b></div>'+kv('Member UPI',esc(m.upi_id)))+'</div>'+
  '<div class="row"><a class="btn ok" style="flex:1" href="'+u+'">'+(mq?'Pay Merchant in UPI App':'Pay Member in UPI App')+'</a></div><div class="row">'+cpBtn(pa,'Copy UPI')+cpBtn((a/100).toFixed(2),'Copy Amount')+'</div>'+
  (mq?'<details><summary>Show QR</summary>'+qr(u)+'</details>':qr(u))+
  '<div class="row"><input id="u'+l.id+'" placeholder="12-digit UTR" inputmode="numeric"><button class="ok" data-a="mark_paid" data-id="'+l.id+'">'+(mq?'Mark Merchant Paid':'Mark as Paid')+'</button></div><div class="row"><a class="l sm" href="#" data-pdf="agreement" data-id="'+l.id+'">Signed agreement (PDF)</a>'+(mq?'<button class="r cp" data-a="reject_payout" data-id="'+l.id+'">Reject</button>':'')+'</div></div>'}
function ownerInbox(){
 const ls=s=>D.loans.filter(l=>l.status===s),fs=D.fs||{},po=ls('awaiting_payout'),mq=po.filter(isMQ),cs=po.filter(l=>!isMQ(l));let o='<h2 style="margin-top:14px">Inbox</h2>';
 if(mx)o+='<div class="card"><div class="row sb" style="margin-top:0"><h2 style="margin:0">Merchant QR payouts</h2><span class="tag mq">MERCHANT QR</span></div><p class="mu sm">Check the payee name your UPI app shows matches the merchant before you pay.</p>'+(mq.map(payRow).join('')||'<span class="mu">Nothing to pay</span>')+'</div>';
 o+='<div class="card"><h2>Cash loan payouts</h2><p class="mu sm">Check the payee name your UPI app shows matches the member before you pay. If your bank blocks the payment link, copy the UPI ID and amount, or share the QR, and pay from your payment app.</p>'+(cs.map(payRow).join('')||'<span class="mu">Nothing to pay out</span>')+'</div>';
 o+='<div class="card"><h2>Loan approvals</h2>'+(ls('pending_owner_approval').map(l=>{const m=U(l.member_id);return'<div class="li"><div class="row sb" style="margin-top:0"><b>'+esc(m.full_name)+'</b>'+ty(l)+'</div><div class="sm mu">'+(isMQ(l)?'Pay '+esc(l.merchant_name)+' '+fm(l.principal-l.disbursal_fee)+' · owes '+fm(l.principal):'Requested '+fm(l.principal))+' · limit '+fm(m.current_limit||0)+' · '+onTime(l.member_id)+'</div><div class="row"><button class="ok" data-a="approve_loan" data-id="'+l.id+'">Approve</button><button class="r" data-a="reject_loan" data-id="'+l.id+'">Reject</button></div></div>'}).join('')||'<span class="mu">Nothing pending</span>')+'</div>';
 o+='<div class="card"><h2>Repayments to confirm</h2><p class="mu sm">Before confirming, check the amount, sender and UTR in your bank or UPI app.</p>'+(D.reps.filter(r=>r.status==='pending').map(r=>'<div class="li"><div class="row sb" style="margin-top:0"><b>'+esc(U(r.member_id).full_name)+'</b><b>'+fm(r.total_paid)+'</b></div><div class="sm mu">'+fm(r.principal_paid)+' principal'+(r.fee?' + fee '+fm(r.fee):'')+(r.late_fee_paid?' + late '+fm(r.late_fee_paid):'')+' · '+new Date(r.created_at).toLocaleString()+'</div><div class="row"><span>UTR <b>'+esc(r.utr)+'</b></span>'+cpBtn(r.utr,'Copy UTR')+'</div><div class="row"><button class="ok" data-a="confirm_repayment" data-id="'+r.id+'">Confirm Repayment</button><button class="r" data-a="reject_repayment" data-id="'+r.id+'">Reject UTR</button></div></div>').join('')||'<span class="mu">None</span>')+'</div>';
 const q=ls('queued').sort((a,b)=>a.queue_position-b.queue_position);
 o+='<div class="card"><h2>Queue</h2>'+(q.map(l=>'<div class="row sb">'+esc(U(l.member_id).full_name)+' · '+fm(l.principal)+' · expires in '+Math.max(0,Math.ceil((Date.parse(l.queue_expires_at)-Date.now())/864e5))+'d<span><button class="g cp" data-a="queue_move" data-dir="-1" data-id="'+l.id+'">↑</button> <button class="g cp" data-a="queue_move" data-dir="1" data-id="'+l.id+'">↓</button></span></div>').join('')||'<span class="mu">Empty</span>')+'<p class="mu sm">Free pool: '+fm(fs.free||0)+'</p></div>';
 return o}
function ownerPool(){const fs=D.fs||{},L=D.led.filter(x=>lfilt==='all'||x.account===lfilt);
 return'<h2 style="margin-top:14px">Pool</h2><div class="g3"><div class="kpi"><span class="mu">Total Pool Capital</span><div class="big">'+fm((fs.pool||0)+(fs.outstanding||0))+'</div></div><div class="kpi"><span class="mu">Free Available Cash</span><div class="big">'+fm(fs.free||0)+'</div></div><div class="kpi"><span class="mu">Total Fee Revenue</span><div class="big">'+fm(fs.revenue||0)+'</div></div></div>'+
  '<div class="card"><h2>Cash management</h2><label class="f" for="pa">Amount (₹)</label><input id="pa" type="number" inputmode="decimal" placeholder="₹ amount"><div class="row"><button class="ok" data-a="owner_cash" data-k="topup">+ Top Up Pool</button><button class="g" data-a="owner_cash" data-k="withdrawal">- Withdraw</button><button class="g" data-a="owner_cash" data-k="revenue_to_pool">↻ Revenue to Pool</button></div><p class="mu sm">Top up and withdraw only update your records. The app cannot move real money.</p></div>'+
  '<div class="card"><h2>Ledger (insert-only)</h2><div class="pills">'+[['all','All'],['pool','Pool'],['revenue','Revenue']].map(([k,t])=>'<button data-lf="'+k+'" class="'+(lfilt===k?'on':'')+'">'+t+'</button>').join('')+'</div>'+(L.map(x=>'<div class="led"><div><b>'+esc(x.entry_type)+'</b> <span class="mu sm">'+esc(x.account)+(x.loan_id?' · loan #'+x.loan_id:'')+(x.note?' · '+esc(x.note):'')+'</span><div class="mu sm">'+new Date(x.created_at).toLocaleString()+'</div></div><span class="a '+(x.amount>=0?'p':'n')+'">'+(x.amount>=0?'+':'-')+fm(Math.abs(x.amount))+'</span></div>').join('')||'<span class="mu">No entries</span>')+'</div>'}
function ownerMembers(){const ms=D.pr.filter(m=>m.role==='member'),act=(D.iv||[]).find(i=>i.status==='open'&&Date.parse(i.expires_at)>Date.now());
 return'<h2 style="margin-top:14px">Members</h2><div class="card"><h2>Invite code</h2><button class="ok blk" data-a="create_invite">+ Generate 7-Day Invite Code</button>'+(act?'<div class="bd center" style="margin-top:12px"><div class="big" style="letter-spacing:3px">'+esc(act.code)+'</div><div class="mu sm">expires '+new Date(act.expires_at).toLocaleDateString()+'</div><div class="row" style="justify-content:center">'+cpBtn(act.code,'Copy Code')+'<button type="button" class="g cp" data-shtxt="'+esc('Join my Emerger Loan circle. Sign in with Google and use invite code '+act.code+' (valid 7 days).')+'">Share Invite</button></div></div>':'')+'<p class="mu sm">Recent codes: '+((D.iv||[]).slice(0,5).map(i=>esc(i.code)+' ('+esc(i.status)+')').join(', ')||'none')+'</p></div>'+
  (ms.map(m=>{const ll=D.loans.find(l=>l.member_id===m.id&&LIVE.includes(l.status));
   return'<div class="card"><div class="row sb" style="margin-top:0"><b>'+esc(m.full_name)+'</b><span class="tag'+(m.status==='active'?' ok':' r')+'">'+esc(m.status.toUpperCase())+'</span></div><div class="bd">'+kv('Mobile',esc(m.mobile||'–'))+kv('UPI ID',esc(m.upi_id))+kv('Current limit',fm(m.current_limit))+kv('Live loan',ll?NM[ll.status]+' · '+fm(ll.principal):'None')+kv('Record',onTime(m.id))+'</div><div class="row"><input id="lm'+m.id+'" type="number" inputmode="decimal" placeholder="New limit ₹"><button class="g" data-a="set_limit" data-id="'+m.id+'">Edit Limit</button></div><div class="row">'+(m.status==='active'?'<button class="g" data-a="set_status" data-v="suspended" data-id="'+m.id+'">Suspend</button>':'<button class="ok" data-a="set_status" data-v="active" data-id="'+m.id+'">'+(m.status==='pending'?'Approve member':'Reinstate')+'</button>')+'<button class="r" data-a="set_status" data-v="blocked" data-id="'+m.id+'">Block</button><button class="g" data-pdf="statement" data-id="'+m.id+'">📄 Statement PDF</button></div></div>'}).join('')||'<div class="card mu">No members yet. Generate an invite code to add one.</div>')}
function ownerReports(){const fs=D.fs||{},op=D.loans.filter(l=>OPEN.includes(l.status)),cl=D.loans.filter(l=>l.status==='closed'),tot=(fs.pool||0)+(fs.outstanding||0),
  od=op.filter(l=>l.status!=='active').reduce((s,l)=>s+outP(l),0),rate=cl.length?R(cl.filter(l=>l.closed_on_time).length*100/cl.length)+'%':'–',ut=tot>0?R((fs.outstanding||0)*100/tot)+'%':'–';
 return'<h2 style="margin-top:14px">Reports</h2><div class="card"><h2>Performance</h2><div class="g2"><div class="kpi"><span class="mu">On-time repayment rate</span><div class="big">'+rate+'</div></div><div class="kpi"><span class="mu">Pool utilization</span><div class="big">'+ut+'</div></div><div class="kpi"><span class="mu">Principal outstanding</span><div class="big">'+fm(fs.outstanding||0)+'</div></div><div class="kpi"><span class="mu">Overdue / defaulted</span><div class="big">'+fm(od)+'</div></div><div class="kpi"><span class="mu">Net fee revenue</span><div class="big">'+fm((fs.fees||0)+(fs.late_fees||0))+'</div></div><div class="kpi"><span class="mu">Ceiling per member</span><div class="big">'+fm(fs.ceiling||0)+'</div></div></div><p class="mu sm">Processing fees '+fm(fs.fees||0)+' · late fees '+fm(fs.late_fees||0)+'</p></div>'+
  '<div class="card"><h2>Member performance</h2><div class="sc"><table><tr><th>Member</th><th>On-time</th><th>Limit</th><th>Overdue</th></tr>'+D.pr.filter(m=>m.role==='member').map(m=>{const c=D.loans.filter(l=>l.member_id===m.id&&l.status==='closed'),ot=c.filter(l=>l.closed_on_time).length,o2=op.filter(l=>l.member_id===m.id&&l.status!=='active').reduce((s,l)=>s+outP(l),0);return'<tr><td>'+esc(m.full_name)+'</td><td>'+(c.length?ot+'/'+c.length:'–')+'</td><td>'+fm(m.current_limit)+'</td><td>'+fm(o2)+'</td></tr>'}).join('')+'</table></div></div>'+
  '<div class="card"><h2>Risk</h2>'+(op.filter(l=>l.status!=='active').map(l=>esc(U(l.member_id).full_name)+': '+fm(outP(l))+' outstanding, '+(-dd(l.due_date))+' days late, late fees '+fm(lfDue(l))).join('<br>')||'<span class="mu">No overdue loans</span>')+'<br><span class="mu sm">Expected collections: '+fm(fs.outstanding||0)+'</span></div>'+
  '<div class="card"><h2>Export</h2><div class="row"><button class="g" data-a="exportcsv">Download Full CSV Backup</button><button class="g" data-a="ledgerpdf">Download Ledger PDF</button></div><p class="mu sm">Keep backups somewhere safe and private.</p></div>'}
function ownerSettings(){
 return'<h2 style="margin-top:14px">Settings</h2>'+settingsView()+securityCard()+'<div class="card"><h2>Maintenance &amp; audit</h2><button class="g" data-a="daily_job">⚡ Run Midnight Daily Job Now</button><p class="mu sm">It runs automatically at midnight IST. Safe to run again.</p><div class="sep"></div><h3>Audit log</h3>'+(D.au.map(a=>'<div class="li sm"><b>'+esc(a.action)+'</b> '+esc(a.target_table)+' '+esc(a.target_id)+'<div class="mu">'+new Date(a.created_at).toLocaleString()+'</div></div>').join('')||'<span class="mu">Empty</span>')+'</div>'}

// ---- shell: header, banner, drawer, nav
const seenKey=()=>'emerger-nt:'+(me&&me.id),seen=()=>{try{return +localStorage.getItem(seenKey())||0}catch(e){return 0}};
const unread=()=>D&&me?D.nt.filter(n=>n.id>seen()).length:0;
function seenAll(){try{if(D&&D.nt.length)localStorage.setItem(seenKey(),Math.max(...D.nt.map(n=>n.id)))}catch(e){}}
let wasSeen=0;
function drawerHtml(){if(!drawer||!D)return'';
 return'<div class="dr"><h2>Notifications</h2>'+(D.nt.map(n=>'<div class="it'+(n.id>wasSeen?' nw':'')+'"><b>'+esc(n.title)+'</b>'+esc(n.body)+'<div class="mu">'+new Date(n.created_at).toLocaleString()+'</div></div>').join('')||'<div class="it mu">Nothing yet</div>')+'</div>'}
function banner(){const z=$('banner-zone');z.innerHTML=busy?'<div class="bn l">Loading…</div>':msg?'<div class="bn '+(mk==='s'?'s':mk==='i'?'i':'e')+'">'+esc(msg)+'</div>':'';
 clearTimeout(clr);if(msg&&mk==='s'&&!busy){const m0=msg;clr=setTimeout(()=>{if(msg===m0){msg='';banner()}},7000)}}
function navHtml(){if(!me||locked||!D||!me.mobile)return'';const T=me.role==='owner'?OT:MT,n=inboxN();
 return'<div class="in">'+T.map(([k,t,i])=>'<button data-t="'+k+'" class="'+(k===tab?'on':'')+'"'+(k===tab?' aria-current="page"':'')+'><span class="ic">'+i+'</span>'+t+(k==='inbox'&&n?'<span class="cnt">'+n+'</span>':'')+'</button>').join('')+'</div>'}
let lastModals='';
function renderModals(){const h=modalsHtml();if(h!==lastModals){lastModals=h;$('modals').innerHTML=h;if(typeof scanAfterRender==='function')scanAfterRender()}}
function snapshot(){const s={},a=document.activeElement;document.querySelectorAll('#app input[id]').forEach(i=>{s[i.id]=i.value});return{s,f:a&&a.id&&$('app').contains(a)?a.id:null}}
let fresh=false;
function restore(x){if(!fresh)for(const k in x.s){const i=$(k);if(i&&i.value!==x.s[k])i.value=x.s[k]}fresh=false;if(x.f&&$(x.f))try{$(x.f).focus()}catch(e){}}
function draw(){
 if(!sb)return;const sp=$('agr')?$('agr').scrollTop:0,snap=snapshot();
 const ready=!!(me&&me.mobile&&!locked);
 $('role').style.display=ready?'':'none';$('role').textContent=me?me.role.toUpperCase():'';
 $('bell').style.display=ready&&D?'':'none';$('pinb').style.display=ready?'':'none';
 if(!drawer)wasSeen=seen();const u=ready&&D?(drawer?0:unread()):0;$('bellc').style.display=u?'':'none';$('bellc').textContent=u>9?'9+':u;
 let v;
 if(!me)v=hasUser?joinView():loginView();
 else if(!me.mobile)v=mobView();
 else v=locked?'':!D?'<p class="mu">Loading…</p>':me.role==='owner'?ownerView():memberView();
 banner();$('drawer').innerHTML=locked?'':drawerHtml();
 $('app').innerHTML=v;restore(snap);
 const nv=navHtml();$('nav').innerHTML=nv;document.body.classList.toggle('nonav',!nv);
 renderModals();
 if($('agr')){$('agr').scrollTop=sp;agrCheck()}}
boot();
