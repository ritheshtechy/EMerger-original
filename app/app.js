const $=i=>document.getElementById(i),R=Math.round;
const fm=p=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const P=i=>R((parseFloat($(i)&&$(i).value)||0)*100);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const NM={pending_owner_approval:'Pending approval',queued:'Queued',awaiting_signature:'Awaiting signature',awaiting_payout:'Awaiting payout',active:'Active',overdue:'Overdue',defaulted:'Defaulted',closed:'Closed',rejected:'Rejected',cancelled:'Cancelled',expired:'Expired'};
const LIVE=['pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted'],OPEN=['active','overdue','defaulted'];
let sb,isOwnerMail=false,me=null,D=null,hasUser=false,tab='inbox',msg='',lg={step:'email',email:''},tm,booted=false;
const ist=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const dd=d=>Math.round((Date.parse(d)-Date.parse(ist()))/864e5);
const U=id=>(D.pr.find(u=>u.id===id)||{full_name:'?',upi_id:''});
const outP=l=>l.principal-D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed').reduce((s,r)=>s+r.principal_paid,0);
const lfDue=l=>D.lf.filter(f=>f.loan_id===l.id).reduce((s,f)=>s+f.amount,0)-l.late_fee_paid;
const fee=a=>R(a*D.set.fee_rate_bps/10000);
const upi=(pa,pn,a,n)=>'upi://pay?pa='+encodeURIComponent(pa).replace('%40','@')+'&pn='+encodeURIComponent(pn)+(a?'&am='+(a/100).toFixed(2):'')+'&cu=INR&tn='+encodeURIComponent((n||'Emerger Loan').slice(0,40));

async function boot(){
 if(!window.CFG||CFG.url.includes('YOUR-PROJECT')){$('app').innerHTML='<div class="msg">Open <code>app/config.js</code> and paste your Supabase URL and anon key (see README).</div>';return}
 sb=supabase.createClient(CFG.url,CFG.key,{auth:{flowType:'pkce'}});
 sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'){me=null;D=null;hasUser=false;lg={step:'email',email:''};draw()}});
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
 if(me){if(hasPin())locked=true;await load();if(!booted){booted=true;sb.channel('live').on('postgres_changes',{event:'*',schema:'public'},()=>{clearTimeout(tm);tm=setTimeout(load,400)}).subscribe()}}
 draw();
}
async function load(){
 const q=(t,o)=>{let x=sb.from(t).select('*');return o?x.order(o,{ascending:false}):x};
 const [lo,re,lf,pr,nt,se]=await Promise.all([q('loans','id'),q('repayments','id'),q('late_fees'),q('profiles'),sb.from('notifications').select('*').order('id',{ascending:false}).limit(20),q('settings')]);
 D={loans:lo.data||[],reps:re.data||[],lf:lf.data||[],pr:pr.data||[],nt:nt.data||[],set:Object.fromEntries((se.data||[]).map(s=>[s.key,+s.value]))};
 if(me.role==='owner'){
  const [le,au,iv,fs]=await Promise.all([sb.from('ledger_entries').select('*').order('id',{ascending:false}).limit(30),sb.from('audit_log').select('*').order('id',{ascending:false}).limit(30),q('invites','created_at'),sb.rpc('fund_summary')]);
  D.led=le.data||[];D.au=au.data||[];D.iv=iv.data||[];D.fs=fs.data;
 }
 D.owner=(await sb.rpc('owner_info')).data||{};
 draw();
}
const ARGS={
 request_loan:()=>({amt:P('amt')}),cancel_loan:d=>({lid:+d.id}),sign_loan:d=>({lid:+d.id}),
 approve_loan:d=>({lid:+d.id}),reject_loan:d=>({lid:+d.id}),queue_move:d=>({lid:+d.id,dir:+d.dir}),
 mark_paid:d=>({lid:+d.id,utr:($('u'+d.id).value||'').trim()}),submit_repayment:d=>({lid:+d.id,pa:payStep?payStep.amt:P('ra'),utr:($('utr').value||'').trim()}),
 confirm_repayment:d=>({rid:+d.id}),reject_repayment:d=>({rid:+d.id}),owner_cash:d=>({kind:d.k,amt:P('pa')}),
 set_limit:d=>({mid:d.id,amt:P('lm'+d.id)}),set_status:d=>({mid:d.id,st:d.v}),create_invite:()=>({}),daily_job:()=>({}),update_setting:d=>({k:d.k,v:Math.round(parseFloat($('s_'+d.k).value)*(+d.div))})};
const OK={request_loan:'Request sent to the owner.',sign_loan:'Signed. The owner will send the payout.',create_invite:'Invite code created.',daily_job:'Daily job ran.',update_setting:'Setting saved.'};
const em=()=>$('em')&&$('em').value.trim().toLowerCase();
const ACT={
 async google(){const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname,queryParams:{prompt:'select_account'}}});
  if(error)msg=error.message},
 async join(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('join_app',{ic:$('ic').value.trim(),nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error)msg=error.message;else{msg='';await enter()}},
 async claim(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('claim_owner',{nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error)msg=error.message;else{msg='';await enter()}},
 async setmob(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('set_my_mobile',{mob});if(error)msg=error.message;else{msg='';await enter()}},
 async logout(){await sb.auth.signOut()}};
function mobile(){const m=($('mob').value||'').replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,'');if(!/^[6-9]\d{9}$/.test(m)){msg='Enter a valid 10 digit Indian mobile number.';return null}return m}
document.addEventListener('click',async e=>{
 const t=e.target.closest('[data-t]');if(t){tab=t.dataset.t;draw();return}
 const pf=e.target.closest('[data-pdf]');if(pf){e.preventDefault();makePdf(pf.dataset.pdf,pf.dataset.id);return}
 const b=e.target.closest('[data-a]');if(!b)return;const d=b.dataset;b.disabled=true;msg='';
 const f=ACT[d.a]||ACT2[d.a];if(f)await f(d);
 else{
  if(d.a==='sign_loan'&&!$('ok').checked){msg='Tick the agreement box.';draw();return}
  const {error}=await sb.rpc(d.a,ARGS[d.a](d));msg=error?error.message:(OK[d.a]||'');if(!error&&d.a==='submit_repayment'){payStep=null;msg='Repayment submitted. The owner will confirm it.'}
  if(!error&&d.a==='create_invite')tab='members';
  await load();return}
 draw()});
document.addEventListener('input',e=>{if(e.target.id==='amt')prev();else if(e.target.id==='ra')prevR()});
function prev(){const a=P('amt'),f=fee(a);$('pv').textContent=a?'Processing fee '+fm(f)+' · you receive '+fm(a-f)+' · you owe '+fm(a)+' · due in '+D.set.term_days+' days':''}
function prevR(){const a=P('ra'),l=D.loans.find(x=>x.member_id===me.id&&OPEN.includes(x.status));if(l)$('pr').textContent='Pay '+fm(a+lfDue(l))+' = '+fm(a)+' principal'+(lfDue(l)?' + '+fm(lfDue(l))+' late fees':'')+' (no repayment fee)'}
const tg=l=>'<span class="tag'+(['overdue','defaulted'].includes(l.status)?' r':['queued','pending_owner_approval'].includes(l.status)?' w':'')+'">'+NM[l.status]+'</span>';

function loginView(){return'<div class="card"><h2>Welcome</h2><p class="mu">Sign up or log in with your Google account. No password.</p><div class="row"><button data-a="google">Continue with Google</button></div></div>'}
function mobView(){return'<div class="card"><h2>Add your mobile number</h2><p class="mu">Your mobile number is your unique ID in the app. It cannot be shared with another account.</p><div class="row"><input id="mob" placeholder="Mobile number" type="tel" inputmode="numeric" autocomplete="tel"><button data-a="setmob">Save</button><button class="g" data-a="logout">Log out</button></div></div>'}
function joinView(){const f=(i,p,x)=>'<input id="'+i+'" placeholder="'+p+'"'+(x||'')+'>';
 return'<div class="card"><h2>'+(isOwnerMail?'Owner setup':'Join Emerger Loan')+'</h2><p class="mu">'+(isOwnerMail?'This Google account is the owner account. ':'New members need an invite code from the owner. ')+'Your mobile number is your unique ID in the app and cannot be shared with another account.</p><div class="row">'+(isOwnerMail?'':f('ic','Invite code'))+f('nm','Full name')+f('mob','Mobile number',' type="tel" inputmode="numeric" autocomplete="tel"')+f('up','Your UPI ID')+'</div><div class="row"><button data-a="'+(isOwnerMail?'claim':'join')+'">'+(isOwnerMail?'Set up owner account':'Join as member')+'</button><button class="g" data-a="logout">Use another account</button></div></div>'}

function memberView(){
 const m=me,h=D.loans.filter(l=>l.member_id===m.id),l=h.find(x=>LIVE.includes(x.status));let o='';
 o+='<div class="g3"><div class="card"><span class="mu">Your limit</span><div class="big">'+fm(m.current_limit)+'</div></div><div class="card"><span class="mu">Account</span><div class="big">'+m.status+'</div></div></div>';
 if(!l&&m.status==='pending')o+='<div class="card"><h2>Waiting for approval</h2><p class="mu">The owner has to approve your account before you can borrow. You will get a notification.</p></div>';
 else if(!l)o+='<div class="card"><h2>Request a loan</h2><div class="row"><input id="amt" type="number" placeholder="₹ amount"><button data-a="request_loan">Continue</button></div><div id="pv" class="mu"></div><p class="mu">Min '+fm(D.set.min_loan)+'. Up to '+D.set.auto_approve_pct+'% of your limit is auto-approved.</p></div>';
 else{const oP=outP(l);o+='<div class="card"><h2>Loan #'+l.id+' '+tg(l)+'</h2><p>Principal '+fm(l.principal)+' · processing fee '+fm(l.disbursal_fee)+' · you receive '+fm(l.principal-l.disbursal_fee)+(l.due_date?'<br>Outstanding '+fm(oP)+' · late fees due '+fm(lfDue(l))+' · due '+l.due_date+' ('+(dd(l.due_date)>=0?dd(l.due_date)+' days left':-dd(l.due_date)+' days late')+')':'')+'</p>';
  if(l.status==='awaiting_signature')o+='<label><input type="checkbox" id="ok" style="width:auto"> I accept the loan terms (e-sign)</label><div class="row"><button data-a="sign_loan" data-id="'+l.id+'">Sign agreement</button></div>';
  if(['pending_owner_approval','queued'].includes(l.status))o+='<p class="mu">'+(l.status==='queued'?'Expires '+new Date(l.queue_expires_at).toLocaleDateString()+'. ':'')+'</p><button class="g" data-a="cancel_loan" data-id="'+l.id+'">Cancel request</button>';
  if(OPEN.includes(l.status))o+=''+repayBox(l,oP);
  o+='</div>'}
 o+='<div class="card"><h2>History</h2><div class="sc"><table><tr><th>#</th><th>Amount</th><th>Status</th><th>On time</th><th></th></tr>'+h.map(x=>'<tr><td>'+x.id+'</td><td>'+fm(x.principal)+'</td><td>'+tg(x)+'</td><td>'+(x.status==='closed'?(x.closed_on_time?'Yes':'No'):'')+'</td><td>'+(['awaiting_signature','awaiting_payout','active','overdue','defaulted','closed'].includes(x.status)?'<a href="#" data-pdf="agreement" data-id="'+x.id+'">Agreement PDF</a>':'')+'</td></tr>').join('')+'</table></div></div>';
 return o+rcpts(me.id)+notes()}
const notes=()=>'<div class="card"><h2>Notifications</h2>'+(D.nt.slice(0,10).map(n=>'<div><b>'+esc(n.title)+'</b> '+esc(n.body)+' <span class="mu">'+new Date(n.created_at).toLocaleDateString()+'</span></div>').join('')||'<span class="mu">None</span>')+'</div>';

function ownerView(){
 const T=['inbox','members','pool','reports','settings','audit'],ls=s=>D.loans.filter(l=>l.status===s),fs=D.fs||{};let o='<div class="row tabs">'+T.map(t=>'<button data-t="'+t+'" class="'+(t===tab?'on':'')+'">'+t[0].toUpperCase()+t.slice(1)+'</button>').join('')+'</div>';
 if(tab==='inbox'){
  o+='<div class="card"><h2>Approvals</h2>'+(ls('pending_owner_approval').map(l=>'<div class="row">'+esc(U(l.member_id).full_name)+' · '+fm(l.principal)+' (limit '+fm(U(l.member_id).current_limit)+')<button data-a="approve_loan" data-id="'+l.id+'">Approve</button><button class="r" data-a="reject_loan" data-id="'+l.id+'">Reject</button></div>').join('')||'<span class="mu">Nothing pending</span>')+'</div>';
  o+='<div class="card"><h2>Awaiting payout</h2><p class="mu">Check the payee name your UPI app shows matches the member before you pay. If the payment link is blocked by your bank, copy the UPI ID and amount, or share the QR, and pay from your payment app.</p>'+(ls('awaiting_payout').map(l=>{const m=U(l.member_id),a=l.principal-l.disbursal_fee;return'<div class="row">'+esc(m.full_name)+' · send <b>'+fm(a)+'</b> to '+esc(m.upi_id)+' <a href="'+upi(m.upi_id,m.full_name,a,'Emerger loan #'+l.id)+'" class="btn">Pay '+fm(a)+' in UPI app</a> '+cpBtn(m.upi_id)+cpBtn((a/100).toFixed(2),'Copy amount')+qr(upi(m.upi_id,m.full_name,a,'Emerger loan #'+l.id))+'<input id="u'+l.id+'" placeholder="UTR"><button data-a="mark_paid" data-id="'+l.id+'">Mark as paid</button></div>'}).join('')||'<span class="mu">Nothing to pay out</span>')+'</div>';
  o+='<div class="card"><h2>Repayments to confirm</h2><p class="mu">Before confirming, check the amount, sender and UTR in your bank or UPI app.</p>'+(D.reps.filter(r=>r.status==='pending').map(r=>'<div class="row">'+esc(U(r.member_id).full_name)+' · '+fm(r.total_paid)+' ('+fm(r.principal_paid)+' principal'+(r.fee?' + fee '+fm(r.fee):'')+(r.late_fee_paid?' + late '+fm(r.late_fee_paid):'')+') UTR '+esc(r.utr)+'<button data-a="confirm_repayment" data-id="'+r.id+'">Confirm</button><button class="r" data-a="reject_repayment" data-id="'+r.id+'">Reject</button></div>').join('')||'<span class="mu">None</span>')+'</div>';
  const q=ls('queued').sort((a,b)=>a.queue_position-b.queue_position);
  o+='<div class="card"><h2>Queue</h2>'+(q.map(l=>'<div class="row">'+esc(U(l.member_id).full_name)+' · '+fm(l.principal)+' · expires in '+Math.max(0,Math.ceil((Date.parse(l.queue_expires_at)-Date.now())/864e5))+'d<button class="g" data-a="queue_move" data-dir="-1" data-id="'+l.id+'">↑</button><button class="g" data-a="queue_move" data-dir="1" data-id="'+l.id+'">↓</button></div>').join('')||'<span class="mu">Empty</span>')+'<p class="mu">Free pool: '+fm(fs.free||0)+'</p></div>'}
 if(tab==='members')o+='<div class="card"><h2>Invites</h2><button data-a="create_invite">Generate invite code</button>'+D.iv.slice(0,6).map(i=>'<div class="row"><b>'+i.code+'</b><span class="tag'+(i.status!=='open'?' w':'')+'">'+i.status+'</span><span class="mu">expires '+new Date(i.expires_at).toLocaleDateString()+'</span></div>').join('')+'</div><div class="card"><h2>Members</h2>'+D.pr.filter(m=>m.role==='member').map(m=>'<div class="row"><b>'+esc(m.full_name)+'</b><span class="tag'+(m.status!=='active'?' r':'')+'">'+m.status+'</span>limit '+fm(m.current_limit)+'<input id="lm'+m.id+'" type="number" placeholder="new limit ₹"><button class="g" data-a="set_limit" data-id="'+m.id+'">Override</button>'+(m.status==='active'?'<button class="g" data-a="set_status" data-v="suspended" data-id="'+m.id+'">Suspend</button>':'<button data-a="set_status" data-v="active" data-id="'+m.id+'">'+(m.status==='pending'?'Approve member':'Reinstate')+'</button>')+'<button class="r" data-a="set_status" data-v="blocked" data-id="'+m.id+'">Block</button> <a href="#" data-pdf="statement" data-id="'+m.id+'">Statement PDF</a></div>').join('')+'</div>';
 if(tab==='pool')o+='<div class="card"><h2>Pool and revenue</h2><div class="g3"><div><span class="mu">Pool</span><div class="big">'+fm(fs.pool||0)+'</div></div><div><span class="mu">Free</span><div class="big">'+fm(fs.free||0)+'</div></div><div><span class="mu">Revenue</span><div class="big">'+fm(fs.revenue||0)+'</div></div></div><div class="row"><input id="pa" type="number" placeholder="₹ amount"><button data-a="owner_cash" data-k="topup">Top up</button><button class="g" data-a="owner_cash" data-k="withdrawal">Withdraw</button><button class="g" data-a="owner_cash" data-k="revenue_to_pool">Revenue → pool</button></div></div><div class="card"><h2>Ledger (insert-only)</h2><div class="sc"><table><tr><th>Date</th><th>Account</th><th>Type</th><th>Amount</th></tr>'+D.led.map(x=>'<tr><td>'+new Date(x.created_at).toLocaleDateString()+'</td><td>'+x.account+'</td><td>'+x.entry_type+'</td><td>'+fm(x.amount)+'</td></tr>').join('')+'</table></div></div>';
 if(tab==='reports'){const op=D.loans.filter(l=>OPEN.includes(l.status));
  o+='<div class="card"><h2>Fund overview</h2><div class="g3"><div><span class="mu">Total pool</span><div class="big">'+fm((fs.pool||0)+(fs.outstanding||0))+'</div></div><div><span class="mu">Lent out</span><div class="big">'+fm(fs.outstanding||0)+'</div></div><div><span class="mu">Available</span><div class="big">'+fm(fs.free||0)+'</div></div><div><span class="mu">Ceiling / member</span><div class="big">'+fm(fs.ceiling||0)+'</div></div></div></div>';
  o+='<div class="card"><h2>Revenue</h2>Processing fees '+fm(fs.fees||0)+' · late fees '+fm(fs.late_fees||0)+' · total '+fm((fs.fees||0)+(fs.late_fees||0))+'</div>';
  o+='<div class="card"><h2>Member performance</h2><div class="sc"><table><tr><th>Member</th><th>On-time</th><th>Limit</th><th>Overdue now</th></tr>'+D.pr.filter(m=>m.role==='member').map(m=>{const c=D.loans.filter(l=>l.member_id===m.id&&l.status==='closed'),ot=c.filter(l=>l.closed_on_time).length,od=op.filter(l=>l.member_id===m.id&&l.status!=='active').reduce((s,l)=>s+outP(l),0);return'<tr><td>'+esc(m.full_name)+'</td><td>'+(c.length?ot+'/'+c.length:'–')+'</td><td>'+fm(m.current_limit)+'</td><td>'+fm(od)+'</td></tr>'}).join('')+'</table></div></div>';
  o+='<div class="card"><h2>Risk</h2>'+(op.filter(l=>l.status!=='active').map(l=>esc(U(l.member_id).full_name)+': '+fm(outP(l))+' outstanding, '+(-dd(l.due_date))+' days late, late fees '+fm(lfDue(l))).join('<br>')||'<span class="mu">No overdue loans</span>')+'<br><span class="mu">Expected collections: '+fm(fs.outstanding||0)+'</span></div>'}
 if(tab==='settings')o+=settingsView();
 if(tab==='audit')o+='<div class="card"><h2>Audit log</h2>'+(D.au.map(a=>'<div>'+new Date(a.created_at).toLocaleString()+': '+esc(a.action)+' '+esc(a.target_table)+' '+esc(a.target_id)+'</div>').join('')||'<span class="mu">Empty</span>')+'<div class="row"><button class="g" data-a="daily_job">Run daily job now</button><button class="g" data-a="exportcsv">Backup: download CSV</button><span class="mu">Runs automatically at midnight IST. Safe to run again.</span></div></div>'+notes();
 return o}

function draw(){
 if(!sb)return;
 $('out').style.display=hasUser?'':'none';$('pinb').style.display=me?'':'none';$('who').textContent=me?me.full_name+' · '+me.role:'';
 let v;
 if(!me)v=hasUser?joinView():loginView();
 else if(!me.mobile)v=mobView();
 else v=locked?lockView():!D?'<p class="mu">Loading…</p>':me.role==='owner'?ownerView():memberView();
 $('app').innerHTML=(msg?'<div class="msg">'+esc(msg)+'</div>':'')+(showPin&&me&&!locked?pinCard():'')+v}
boot();
